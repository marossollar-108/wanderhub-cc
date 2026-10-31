// Meno appky a model, na ktorom beží. Meno je rovnaké ako v Docku a v ponuke aplikácií (`CC <meno>`).

export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

/** [model, názov, popis]. Env pre Claude Code skladá Rust, viď docs/spec.md → Účet. */
export const DEEPSEEK_MODELS = [
  ['deepseek-flash', 'Flash', 'Lacnejší, číta aj obrázky. Toto odporúča návod DeepSeeku pre Claude Code.'],
  ['deepseek-v4-pro', 'V4 Pro', 'Silnejší a drahší, obrázky nespracuje. Subagenti ostávajú na modeli Flash.'],
];

export const DEEPSEEK_DATA_WARNING =
  'Všetko, čo session prečíta alebo spustí (kód, .env, výstupy príkazov, tvoje pravidlá), odchádza na servery DeepSeeku v Číne a ich podmienky nevylučujú tréning na týchto dátach. Nepúšťaj to na repá s osobnými údajmi ani s tajomstvami.';

export const appLabel = (profile) => `CC ${profile.name}`;

/** Model pri režime DeepSeek, inak `null` (Claude netreba zvlášť označovať). */
export const engineOf = (profile, model) => (profile.accountMode === 'deepseek' ? model || DEFAULT_DEEPSEEK_MODEL : null);

export const windowTitle = (profile, engine) => (engine ? `${appLabel(profile)} · ${engine}` : appLabel(profile));
