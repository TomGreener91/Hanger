const { execSync } = require('node:child_process');

module.exports = {
  packagerConfig: {
    asar: true,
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
    {
      name: '@electron-forge/maker-squirrel',
      config: {},
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: {},
    },
    {
      name: '@electron-forge/maker-rpm',
      config: {},
    },
  ],
};
