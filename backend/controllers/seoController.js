import Product from '../models/Product.js';
import Category from '../models/Category.js';

const resolvePublicSiteUrl = () => {
  const candidate = (process.env.PUBLIC_SITE_URL || process.env.CLIENT_URL || '').trim().replace(/\/+$/, '');
  if (!candidate || candidate.includes('localhost') || candidate.includes('127.0.0.1')) {
    return 'https://hayroo.store';
  }
  return candidate;
};

const SITE_URL = resolvePublicSiteUrl();

const STATIC_ROUTES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/products', changefreq: 'daily', priority: '0.9' },
  { path: '/about', changefreq: 'monthly', priority: '0.7' },
  { path: '/contact', changefreq: 'monthly', priority: '0.7' },
  { path: '/faq', changefreq: 'monthly', priority: '0.7' },
  { path: '/privacy', changefreq: 'yearly', priority: '0.4' },
  { path: '/terms', changefreq: 'yearly', priority: '0.4' },
  { path: '/refund-policy', changefreq: 'monthly', priority: '0.5' },
  { path: '/shipping-policy', changefreq: 'monthly', priority: '0.5' },
];

const escapeXml = (str) =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

export const getDynamicSitemapXml = async (req, res, next) => {
  try {
    const [categories, products] = await Promise.all([
      Category.find({ isActive: true }).select('name updatedAt').lean(),
      Product.find({ isPublished: true }).select('slug updatedAt').sort({ updatedAt: -1 }).limit(1000).lean(),
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const urls = [];

    for (const route of STATIC_ROUTES) {
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${SITE_URL}${route.path}`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${route.changefreq}</changefreq>\n    <priority>${route.priority}</priority>\n  </url>`
      );
    }

    for (const cat of categories) {
      const mod = cat.updatedAt ? new Date(cat.updatedAt).toISOString().slice(0, 10) : today;
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${SITE_URL}/products?category=${encodeURIComponent(cat.name)}`)}</loc>\n    <lastmod>${mod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
      );
    }

    for (const prod of products) {
      if (!prod.slug) continue;
      const mod = prod.updatedAt ? new Date(prod.updatedAt).toISOString().slice(0, 10) : today;
      urls.push(
        `  <url>\n    <loc>${escapeXml(`${SITE_URL}/product/${encodeURIComponent(prod.slug)}`)}</loc>\n    <lastmod>${mod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
      );
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(xml);
  } catch (err) {
    return next(err);
  }
};
