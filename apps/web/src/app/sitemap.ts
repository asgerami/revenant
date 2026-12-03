import type { MetadataRoute } from 'next';

const SITE = 'https://revenant-jet.vercel.app';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/r/request/request`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE}/r/webpack/webpack-cli`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${SITE}/r/expressjs/express`, changeFrequency: 'daily', priority: 0.8 },
  ];
}
