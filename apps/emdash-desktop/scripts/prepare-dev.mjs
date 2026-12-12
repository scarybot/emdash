if (!process.env.ELECTRON_EXEC_PATH && !process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
  await import('electron');
}

await import('../../../tooling/scripts/ensure-packages-built.mjs');
