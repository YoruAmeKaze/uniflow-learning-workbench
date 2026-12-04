import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import router from "./router";

document.documentElement.dataset.theme = "light";

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
