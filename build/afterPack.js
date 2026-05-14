const { execSync } = require('child_process');
const path = require('path');

exports.default = async function afterPack(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName !== 'darwin') return;

  const appName = packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);

  const willSign = !!(packager.config.mac && packager.config.mac.identity);
  if (willSign) return;

  try {
    execSync(`codesign --force --deep --sign - "${appPath}"`, { stdio: 'inherit' });
    console.log(`[afterPack] ad-hoc signed ${appPath}`);
  } catch (err) {
    console.warn(`[afterPack] ad-hoc sign failed: ${err.message}`);
  }
};
