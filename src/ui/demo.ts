// Standalone entry for the Vue + Pinia UI shell demo.
//
// Botsmith's only entry (index.html). It mounts App.vue, which binds to the
// headless GameCore via the Pinia store in gameStore.ts.

import "./main.css";

import { createApp } from "vue";
import { createPinia } from "pinia";
import ui from "@nuxt/ui/vue-plugin";
import App from "./App.vue";
import { registerIcons } from "./registerIcons";

// Register the bundled lucide icon subset so <UIcon> resolves offline instead of
// fetching each glyph from the Iconify network API (must run before mount).
registerIcons();

const app = createApp(App);
app.use(createPinia());
app.use(ui);
app.mount("#ui-root");
