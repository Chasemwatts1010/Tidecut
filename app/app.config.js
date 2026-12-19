// Adds build-specific settings on top of app.json.
// APP_VARIANT is set per profile in eas.json. Only the development build may
// load plain-HTTP servers on any host (for a laptop on the same Wi-Fi);
// preview and production builds only talk HTTPS, plus localhost.
module.exports = ({ config }) => {
  const variant = process.env.APP_VARIANT || 'development';
  const ats = { NSAllowsLocalNetworking: true };
  if (variant === 'development') ats.NSAllowsArbitraryLoads = true;
  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: { ...config.ios.infoPlist, NSAppTransportSecurity: ats },
    },
    extra: { ...config.extra, appVariant: variant },
  };
};
