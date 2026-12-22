// Writes the latest release's version and installer link into the built site.
// Usage: node stamp-site.mjs <site/index.html> <release.json from the GitHub releases API>
import { readFileSync, writeFileSync } from 'node:fs';

const [htmlPath, releasePath] = process.argv.slice(2);
const release = JSON.parse(readFileSync(releasePath, 'utf8'));
const installer = release.assets.find((asset) => /^Hangar-Setup-.+\.exe$/.test(asset.name));
if (!installer) throw new Error(`Release ${release.tag_name} has no Hangar-Setup-*.exe asset yet`);

const version = release.tag_name;
const published = new Date(release.published_at).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const sizeMb = `${Math.round(installer.size / 1024 / 1024)} MB`;

const replacements = [
  [/(<a\b[^>]*?\bdata-download\b[^>]*?\bhref=")[^"]*(")/gs, `$1${installer.browser_download_url}$2`],
  [/<span data-version>[^<]*<\/span>/g, `<span data-version>${version}</span>`],
  [/<span data-published>[^<]*<\/span>/g, `<span data-published>${published}</span>`],
  [/<span data-filename>[^<]*<\/span>/g, `<span data-filename>Download ${installer.name}</span>`],
  [/<span data-size>[^<]*<\/span>/g, `<span data-size>Windows 10 and 11, 64-bit · ${sizeMb}</span>`],
];

let html = readFileSync(htmlPath, 'utf8');
for (const [pattern, value] of replacements) {
  if (!pattern.test(html)) throw new Error(`Nothing in ${htmlPath} matches ${pattern}`);
  html = html.replace(pattern, value);
}
writeFileSync(htmlPath, html);
console.log(`Stamped ${version} → ${installer.browser_download_url}`);
