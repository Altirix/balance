// Lets eval scripts import app modules that read Vite's build settings (`import.meta.env`):
// in Node there are none, so each read gets an empty object. Use with `tsx --import`.
import { register } from 'node:module';

register('./vite-env-hooks.mjs', import.meta.url);
