import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { robotsTxt, sitemapXml, siteOrigin } from './src/seo.js';

function publicMetadata(origin) {
  return {
    name: 'public-site-metadata',
    transformIndexHtml() {
      const meta = (key, value, content) => ({ tag: 'meta', attrs: { [key]: value, content } });
      const robots = meta('name', 'robots', origin ? 'index, follow' : 'noindex, nofollow');
      if (!origin) return [robots];
      return [
        robots,
        { tag: 'link', attrs: { rel: 'canonical', href: `${origin}/` } },
        meta('property', 'og:url', `${origin}/`),
        meta('property', 'og:image', `${origin}/images/hero-driver.jpg`),
        meta('name', 'twitter:image', `${origin}/images/hero-driver.jpg`),
        {
          tag: 'script',
          attrs: { type: 'application/ld+json' },
          children: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'ProfessionalService',
            name: 'OnMyAssist',
            url: `${origin}/`,
            areaServed: { '@type': 'City', name: 'Hyderabad' }
          })
        }
      ];
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt(origin) });
      if (origin) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml(origin) });
    }
  };
}

export default defineConfig(({ mode }) => {
  const value = loadEnv(mode, process.cwd()).VITE_PUBLIC_SITE_URL;
  const origin = siteOrigin(value);
  if (value && !origin) throw new Error('VITE_PUBLIC_SITE_URL must be an HTTPS origin without a path or query.');
  return {
    plugins: [react(), publicMetadata(origin)],
    server: {
      host: true,
      port: 5180,
      allowedHosts: true,
      proxy: {
        '/api': {
          target: 'http://localhost:4000',
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (proxyRequest) => {
              proxyRequest.removeHeader('origin');
            });
          }
        }
      }
    }
  };
});
