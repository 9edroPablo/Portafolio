const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
require('dotenv').config();

// Configuración de almacenamiento con Cloudinary
const upload = require('./config/cloudinary');

// Importamos el modelo de Post y de Métricas del Sitio
const Post = require('./models/Post');
const SiteMetric = require('./models/SiteMetric');

const app = express();
const PORT = process.env.PORT || 3000;

// Habilitamos trust proxy para obtener correctamente req.ip detrás de proxies en producción
app.set('trust proxy', true);

// CORS configurable para producción (por defecto permite cualquier origen en desarrollo)
app.use(cors({
  origin: process.env.FRONTEND_URL || '*'
}));
app.use(express.json());

// Middleware de protección opcional para rutas de escritura en producción
// Si defines ADMIN_SECRET en backend/.env, exigirá el header 'x-admin-key'
function requireAdminAuth(req, res, next) {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) {
    return next(); // En desarrollo local sin ADMIN_SECRET configurado, permite el paso
  }
  const providedKey = req.headers['x-admin-key'];
  if (providedKey !== adminSecret) {
    return res.status(401).json({ error: 'No autorizado: Clave de administrador inválida o faltante.' });
  }
  next();
}

// Conexión a MongoDB
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('¡Conectado a la base de datos de MongoDB!'))
  .catch((err) => console.error('Error conectando a MongoDB:', err));

// ==========================================
// RUTAS DE LA API PARA EL BLOG
// ==========================================

// 1. OBTENER todos los artículos (Con filtro opcional por estado y slug)
app.get('/api/posts', async (req, res) => {
  try {
    const { status, slug } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (slug) filter.slug = slug;
    
    const posts = await Post.find(filter).sort({ publishedAt: -1 });
    res.json(posts);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener los artículos' });
  }
});

// 1.b OBTENER un artículo publicado por SLUG (Ruta para la vista pública /blog/[slug])
app.get('/api/posts/slug/:slug', async (req, res) => {
  try {
    const post = await Post.findOne({ slug: req.params.slug, status: 'published' });
    if (!post) {
      return res.status(404).json({ error: 'Artículo no encontrado' });
    }
    res.json(post);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener el artículo por slug' });
  }
});

// 2. OBTENER un solo artículo por ID (Ruta requerida para la Vista Previa)
app.get('/api/posts/:id', async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) {
      return res.status(404).json({ error: 'Artículo no encontrado' });
    }
    res.json(post);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener el artículo' });
  }
});

const postUploadFields = upload.fields([
  { name: 'coverImage', maxCount: 1 },
  { name: 'contentImage', maxCount: 1 }
]);

function optionalPostUpload(req, res, next) {
  if (req.is('multipart/form-data')) {
    return postUploadFields(req, res, next);
  }
  return next();
}

const IMMUTABLE_PUBLISHED_FIELDS = [
  'title',
  'slug',
  'summary',
  'content',
  'technologies',
  'coverImage',
  'contentImage',
  'bgColor',
  'textColor',
  'titleFont'
];

const ALLOWED_UPDATE_FIELDS = [
  ...IMMUTABLE_PUBLISHED_FIELDS,
  'status',
  'publishedAt'
];

// 3. CREAR un nuevo artículo (Soporta procesamiento de FormData e imágenes)
app.post('/api/posts', requireAdminAuth, postUploadFields, async (req, res) => {
  try {
    const postData = { ...req.body };

    if (req.files && req.files.coverImage) {
      postData.coverImage = req.files.coverImage[0].path;
    }

    if (req.files && req.files.contentImage) {
      postData.contentImage = req.files.contentImage[0].path;
    }

    if (typeof postData.technologies === 'string') {
      postData.technologies = postData.technologies
        .split(',')
        .map(tech => tech.trim())
        .filter(Boolean);
    }

    const newPost = new Post(postData);
    const savedPost = await newPost.save();
    res.json(savedPost);
  } catch (error) {
    console.error("Detalle del error al guardar el artículo:", error);
    res.status(500).json({ error: error.message || 'Error al guardar el artículo' });
  }
});

// 3.b SUBIR IMAGEN INLINE PARA EL EDITOR (Cloudinary)
app.post('/api/uploads/image', requireAdminAuth, upload.single('image'), (req, res) => {
  try {
    if (!req.file || !req.file.path) {
      return res.status(400).json({ error: 'No se recibió ninguna imagen para subir.' });
    }
    res.json({ url: req.file.path });
  } catch (error) {
    res.status(500).json({ error: 'Error al subir la imagen.' });
  }
});

// 4. ACTUALIZAR un artículo (PUT / PATCH) con reglas estrictas de estado
async function handleUpdatePost(req, res) {
  try {
    const existingPost = await Post.findById(req.params.id);
    if (!existingPost) {
      return res.status(404).json({ error: 'Artículo no encontrado' });
    }

    const body = req.body || {};
    const hasUploadedFiles = Boolean(
      req.files &&
      ((req.files.coverImage && req.files.coverImage.length > 0) ||
        (req.files.contentImage && req.files.contentImage.length > 0))
    );

    // Regla estricta: un artículo publicado NO puede editarse ni volver a borrador; solo puede archivarse
    if (existingPost.status === 'published') {
      const triesToEditProtectedField = IMMUTABLE_PUBLISHED_FIELDS.some((field) =>
        Object.prototype.hasOwnProperty.call(body, field)
      );
      const isArchiveOnlyTransition =
        body.status === 'archived' && !triesToEditProtectedField && !hasUploadedFiles;

      if (!isArchiveOnlyTransition) {
        return res.status(403).json({
          error:
            'Un artículo publicado no puede editarse ni cambiar a borrador; solo puede archivarse.'
        });
      }

      existingPost.status = 'archived';
      const archivedPost = await existingPost.save();
      return res.json(archivedPost);
    }

    // Borradores (y archivados): permitir edición normal
    const updatePayload = {};
    for (const field of ALLOWED_UPDATE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(body, field)) {
        updatePayload[field] = body[field];
      }
    }

    if (req.files && req.files.coverImage && req.files.coverImage[0]) {
      updatePayload.coverImage = req.files.coverImage[0].path;
    }

    if (req.files && req.files.contentImage && req.files.contentImage[0]) {
      updatePayload.contentImage = req.files.contentImage[0].path;
    }

    if (typeof updatePayload.technologies === 'string') {
      updatePayload.technologies = updatePayload.technologies
        .split(',')
        .map(tech => tech.trim())
        .filter(Boolean);
    }

    if (updatePayload.status === 'published' && !updatePayload.publishedAt) {
      updatePayload.publishedAt = new Date();
    }

    const updatedPost = await Post.findByIdAndUpdate(
      req.params.id,
      updatePayload,
      { new: true, runValidators: true }
    );

    return res.json(updatedPost);
  } catch (error) {
    console.error('Error al actualizar el artículo:', error);
    return res.status(500).json({ error: error.message || 'Error al actualizar el artículo' });
  }
}

app.put('/api/posts/:id', requireAdminAuth, optionalPostUpload, handleUpdatePost);
app.patch('/api/posts/:id', requireAdminAuth, optionalPostUpload, handleUpdatePost);

// 5. ELIMINAR un artículo por ID (prohibido si está publicado)
app.delete('/api/posts/:id', requireAdminAuth, async (req, res) => {
  try {
    const existingPost = await Post.findById(req.params.id);
    if (!existingPost) {
      return res.status(404).json({ error: 'Artículo no encontrado' });
    }

    if (existingPost.status === 'published') {
      return res.status(403).json({
        error:
          'No se puede eliminar un artículo publicado. Un artículo publicado solo puede archivarse.'
      });
    }

    await Post.findByIdAndDelete(req.params.id);
    res.json({ message: 'Artículo eliminado correctamente', id: req.params.id });
  } catch (error) {
    res.status(500).json({ error: 'Error al eliminar el artículo' });
  }
});

// 6. REGISTRAR LECTURA ÚNICA POR IP (Métricas del blog)
app.post('/api/posts/:slug/view', async (req, res) => {
  try {
    const { slug } = req.params;
    const userIp = req.ip || req.socket?.remoteAddress || 'unknown';

    const post = await Post.findOne({ slug });
    if (!post) {
      return res.status(404).json({ error: 'Artículo no encontrado' });
    }

    if (!Array.isArray(post.viewedBy)) {
      post.viewedBy = [];
    }

    // Verificamos si la IP ya está registrada en viewedBy
    if (!post.viewedBy.includes(userIp)) {
      post.views = (post.views || 0) + 1;
      post.viewedBy.push(userIp);
      await post.save();
    }

    res.json({ views: post.views });
  } catch (error) {
    res.status(500).json({ error: 'Error al registrar la lectura' });
  }
});

// 7. REGISTRAR VISITA GENERAL A LA PÁGINA
app.post('/api/metrics/visit', async (req, res) => {
  try {
    const userIp = req.ip || req.socket?.remoteAddress || 'unknown';

    let metric = await SiteMetric.findOne({ key: 'global' });
    if (!metric) {
      metric = new SiteMetric({ key: 'global', totalVisits: 0, visitedBy: [] });
    }

    if (!Array.isArray(metric.visitedBy)) {
      metric.visitedBy = [];
    }

    if (!metric.visitedBy.includes(userIp)) {
      metric.totalVisits = (metric.totalVisits || 0) + 1;
      metric.visitedBy.push(userIp);
      await metric.save();
    }

    res.json({ totalVisits: metric.totalVisits });
  } catch (error) {
    res.status(500).json({ error: 'Error al registrar visita a la página' });
  }
});

// 8. OBTENER MÉTRICAS GLOBALES PARA EL PANEL /ADMIN
app.get('/api/metrics', async (req, res) => {
  try {
    const metric = await SiteMetric.findOne({ key: 'global' });
    const allPosts = await Post.find({}, 'views');
    const totalPostViews = allPosts.reduce((sum, p) => sum + (p.views || 0), 0);

    res.json({
      totalVisits: metric ? metric.totalVisits : 0,
      totalPostViews
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener las métricas' });
  }
});

// ==========================================

app.listen(PORT, () => {
  console.log(`Servidor corriendo en el puerto http://localhost:${PORT}`);
});
