import 'react';
declare module 'react' {
  // React 18 forwards the standard boolean HTML attribute using its empty-string form.
  interface HTMLAttributes<T> { inert?: '' }
}
