const { execSync } = require('node:child_process');

module.exports = {
  packagerConfig: {
    asar: true,
    // Windows exe/taskbar icon; macOS would need an .icns (not provided), so it only applies on win32
    icon: process.platform === 'win32' ? 'public/icon.ico' : undefined,
    // Main, preload and renderer are fully bundled by Vite, so only the build output ships
    ignore: [/^\/(?!dist(\/|$)|dist-electron(\/|$)|package\.json$)/],
  },
  rebuildConfig: {},
  hooks: {
    // electron:start / electron:package / electron:make always run against a fresh build
    generateAssets: async () => {
      execSync('npm run build', { stdio: 'inherit' });
    },
  },
  makers: [
    // Windows-only app: the Squirrel installer is the only target
    {
      name: '@electron-forge/maker-squirrel',
      config: { setupIcon: 'public/icon.ico' },
    },
  ],
};
