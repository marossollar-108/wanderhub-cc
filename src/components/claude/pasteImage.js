// Jediné miesto, kde sa vkladá obrázok zo schránky do session.
import { ptyWrite } from '../../api.js';
import { showToast } from './toast.js';

/** Ctrl+V do PTY – claude si obrázok zo schránky vezme sám. */
export function pasteImage(ptyId) {
  if (!ptyId) return;
  ptyWrite(ptyId, '\x16').catch((e) => console.error('Vloženie obrázka zlyhalo:', e));
  showToast('Obrázok vložený');
}
