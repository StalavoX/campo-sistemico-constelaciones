import { ref } from 'vue';

/** Se activa cuando una versión nueva de la app tomó el control y conviene recargar. */
export const updateAvailable = ref(false);

const UPDATE_CHECK_INTERVAL = 60 * 60 * 1000;

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', async () => {
    // En la primera visita no hay versión anterior: no se muestra aviso.
    const hadController = Boolean(navigator.serviceWorker.controller);
    try {
      const registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) updateAvailable.value = true;
      });
      const checkForUpdate = () => { void registration.update().catch(() => undefined); };
      window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate();
      });
    } catch (error) {
      console.error('No se pudo registrar el modo offline:', error);
    }
  });
}
