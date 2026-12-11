// Managed Node.js hosting can launch this file directly from the repository root.
import('./server/src/index.js').catch((error) => {
  console.error('OnMyAssist failed to start:', error);
  process.exitCode = 1;
});
