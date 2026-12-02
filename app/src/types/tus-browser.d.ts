// Metro does not apply tus-js-client's "browser" field mapping, so the app
// imports the browser build directly; its types are the package's own.
declare module 'tus-js-client/lib.es5/browser/index.js' {
  export * from 'tus-js-client';
}
