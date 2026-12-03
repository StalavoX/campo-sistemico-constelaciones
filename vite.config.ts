import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
const extensions = new Set(['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif']);

async function syncManifest(folder: string) {
  try {
    const directory = join(publicDirectory, folder);
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && extensions.has(entry.name.split('.').at(-1)?.toLowerCase() || ''))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));

    await writeFile(
      join(directory, 'manifest.json'),
      `${JSON.stringify(files.map((file) => `./${folder}/${file}`), null, 2)}\n`,
      'utf8',
    );
  } catch {
    // noop
  }
}

function autoSyncSpritesPlugin(): Plugin {
  return {
    name: 'auto-sync-sprites',
    configureServer(server) {
      const handleFileChange = async (file: string) => {
        const normalized = file.replace(/\\/g, '/');
        if (normalized.includes('/public/sapiens/') && !normalized.endsWith('manifest.json')) {
          await syncManifest('sapiens');
        } else if (normalized.includes('/public/sprites-3x3/') && !normalized.endsWith('manifest.json')) {
          await syncManifest('sprites-3x3');
        }
      };

      server.watcher.on('add', handleFileChange);
      server.watcher.on('unlink', handleFileChange);
    },
  };
}

/** Pone un identificador único de compilación en dist/sw.js para que cada publicación se detecte como versión nueva. */
function stampServiceWorkerPlugin(): Plugin {
  let serviceWorkerPath = '';
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    configResolved(config) {
      serviceWorkerPath = resolve(config.root, config.build.outDir, 'sw.js');
    },
    async closeBundle() {
      const source = await readFile(serviceWorkerPath, 'utf8');
      const buildId = `${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
      await writeFile(serviceWorkerPath, source.replaceAll('__BUILD_ID__', buildId), 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [vue(), autoSyncSpritesPlugin(), stampServiceWorkerPlugin()],
  base: './',
  build: {
    target: 'es2022',
  },
});

