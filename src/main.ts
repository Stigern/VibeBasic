import { getBackend } from './backend/backend';
import { boot } from './boot';
import { blockBrowserKeys } from './browserKeys';
import { requestQuit, showErrorBox, startRuntime } from './runtime/runtimeMain';

blockBrowserKeys(window);
const backend = getBackend();
void boot(backend, {
  startIde: async b => {
    const [{ startIde }, { registerAiOptionsTab }] = await Promise.all([import('./ide/main'), import('./ai/optionsTab')]);
    registerAiOptionsTab(b);
    startIde(b, undefined, { prompt: true });
  },
  startRuntime,
  onQuit: requestQuit,
  showError: t => showErrorBox(t).catch(() => {}),
});
