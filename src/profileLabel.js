// Meno appky a model, na ktorom beží. Meno je rovnaké ako v Docku a v ponuke aplikácií (`CC <meno>`).

export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

/** [model, názov, popis]. Env pre Claude Code skladá Rust, viď docs/spec.md → Účet. */
export const DEEPSEEK_MODELS = [
  ['deepseek-flash', 'Flash', 'Lacnejší, číta aj obrázky. Toto odporúča návod DeepSeeku pre Claude Code.'],
  ['deepseek-v4-pro', 'V4 Pro', 'Silnejší a drahší, obrázky nespracuje. Subagenti ostávajú na modeli Flash.'],
];

export const DEEPSEEK_DATA_WARNING =
  'Všetko, čo session prečíta alebo spustí (kód, .env, výstupy príkazov, tvoje pravidlá), odchádza na servery DeepSeeku v Číne a ich podmienky nevylučujú tréning na týchto dátach. Nepúšťaj to na repá s osobnými údajmi ani s tajomstvami.';

export const DEFAULT_GROK_MODEL = 'grok-4.7';

/** [model, názov, popis]. Ceny sú za 1M tokenov (vstup / výstup), kontext v tokenoch. */
export const GROK_MODELS = [
  ['grok-4.7', 'Grok 4.7', 'Predvolený. Kontext 500k, cena $2 / $6 za 1M tokenov.'],
  ['grok-4.3', 'Grok 4.3', 'Najväčší kontext 1M, cena $1,25 / $2,50 za 1M tokenov.'],
  ['grok-build-0.1', 'Grok Build', 'Najmenší a najlacnejší. Kontext 256k, cena $1 / $2 za 1M tokenov.'],
];

export const GROK_DATA_WARNING =
  'xAI označil Anthropic-kompatibilný endpoint ako deprecated — môže prestať fungovať. Dáta idú na servery xAI.';

export const DEFAULT_OPENUNCENSORED_MODEL = 'deepseek-v4.1-flash-1214-uncensored';

/** [model, názov, popis]. Ceny sú za 1M tokenov (vstup / výstup), kontext v tokenoch. */
export const OPENUNCENSORED_MODELS = [
  ['deepseek-v4.1-flash-1214-uncensored', 'DeepSeek Flash', 'Predvolený. Kontext 1M, cena $0,33 / $1,32 za 1M tokenov. Číta aj obrázky, tool calling.'],
  ['deepseek-v4.1-flash-1214-uncensored-thinking', 'DeepSeek Flash Thinking', 'Ten istý model s uvažovaním. Kontext 1M, cena $0,33 / $1,32 za 1M tokenov.'],
  ['glm-5.3-flash-uncensored', 'GLM-5.3 Flash', 'Najlacnejší. Kontext 1M, cena $0,11 / $0,45 za 1M tokenov.'],
  ['kimi-k3.1-pro-uncensored', 'Kimi K3.1 Pro', 'Najsilnejší a najdrahší. Kontext 1M, cena $2,25 / $4,50 za 1M tokenov.'],
];

export const OPENUNCENSORED_DATA_WARNING =
  'Všetko, čo session prečíta alebo spustí (kód, .env, výstupy príkazov, tvoje pravidlá), odchádza na servery OpenUncensored a jeho poskytovateľov modelov. Nepúšťaj to na repá s osobnými údajmi ani s tajomstvami.';

export const appLabel = (profile) => `CC ${profile.name}`;

/** Model pri režime DeepSeek, Grok alebo OpenUncensored, inak `null` (Claude netreba zvlášť označovať). */
export const engineOf = (profile, model, grokModel, openuncensoredModel) => {
  if (profile.accountMode === 'deepseek') return model || DEFAULT_DEEPSEEK_MODEL;
  if (profile.accountMode === 'grok') return grokModel || DEFAULT_GROK_MODEL;
  if (profile.accountMode === 'openuncensored') return openuncensoredModel || DEFAULT_OPENUNCENSORED_MODEL;
  return null;
};

export const windowTitle = (profile, engine) => (engine ? `${appLabel(profile)} · ${engine}` : appLabel(profile));
