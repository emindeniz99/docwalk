import { compile } from "@inlang/paraglide-js";
import { paraglideOptions } from "./paraglide.ts";

// `pnpm i18n`: writes src/paraglide/ for the typecheck, one file per
// message. Vite and Vitest compile the same messages through their plugin,
// which since Paraglide 3 serves them as virtual modules and leaves only the
// entry points and their declarations in src/paraglide/.
await compile(paraglideOptions);
