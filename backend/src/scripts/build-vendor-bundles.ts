import { writeVendorBundles } from '../code/build/vendor';

/** Image build step (backend/Dockerfile): the prebuilt site runtime the production build gate reads. */
writeVendorBundles()
  .then((files) => console.log(`Vendor bundles written:\n${files.join('\n')}`))
  .catch((error: unknown) => {
    console.error('Vendor bundles failed', error);
    process.exitCode = 1;
  });
