<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { authAPI } from "../api";

const router = useRouter();
const isRegister = ref(false);
const studentId = ref("");
const username = ref("");
const password = ref("");
const loading = ref(false);
const error = ref("");

async function handleSubmit() {
  if (loading.value) return;
  error.value = "";
  loading.value = true;
  try {
    let res;
    if (isRegister.value) {
      res = await authAPI.register({
        student_id: studentId.value,
        username: username.value,
        password: password.value,
      });
    } else {
      res = await authAPI.login(studentId.value, password.value);
    }
    localStorage.setItem("token", res.data.access_token);
    router.push("/");
  } catch (err: any) {
    error.value = err.response?.data?.message
      || err.response?.data?.detail
      || "网络开小差了，请稍后再试";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="login-page">
    <header class="hero">
      <div class="hero-mark" aria-hidden="true">U</div>
      <h1 class="hero-name">UniFlow 智能学习平台</h1>
      <p class="hero-sub">UNIFLOW LEARNING WORKBENCH</p>
    </header>

    <section class="login-card" aria-labelledby="login-heading">
      <div class="card-heading">
        <h2 id="login-heading">{{ isRegister ? "注册账号" : "账号登录" }}</h2>
      </div>
      <p class="mobile-intro">{{ isRegister ? "创建账号，开启校园学习生活" : "用学号和密码登录" }}</p>

      <form @submit.prevent="handleSubmit" :aria-busy="loading">
        <label class="field">
          <span class="field-label">学号</span>
          <input v-model="studentId" placeholder="请输入学号" autocomplete="username" required :disabled="loading" />
        </label>
        <label v-if="isRegister" class="field">
          <span class="field-label">姓名</span>
          <input v-model="username" placeholder="请输入姓名" autocomplete="name" required :disabled="loading" />
        </label>
        <label class="field">
          <span class="field-label">密码</span>
          <input v-model="password" type="password" placeholder="请输入密码" :autocomplete="isRegister ? 'new-password' : 'current-password'" required :disabled="loading" />
        </label>

        <p v-if="error" class="form-error" role="alert">{{ error }}</p>

        <button type="submit" class="submit-btn" :disabled="loading">
          <span v-if="loading" class="loading-spinner" aria-hidden="true"></span>
          {{ loading ? (isRegister ? "注册中…" : "登录中…") : (isRegister ? "注册" : "登录") }}
        </button>
      </form>

      <p class="card-note">登录后即可使用学习工作台，管理你的校园事务</p>
      <p class="switch">
        {{ isRegister ? "已有账号？" : "还没有账号？" }}
        <button type="button" class="switch-link" :disabled="loading" @click="isRegister = !isRegister; error = ''">
          {{ isRegister ? "去登录" : "去注册" }}
        </button>
      </p>
    </section>

    <footer class="stage-foot">
      <p>UniFlow<span class="separator">·</span>智能学习工作台</p>
      <p>本系统仅用于校内教学，请勿在公共设备上保持登录</p>
    </footer>
  </main>
</template>

<style scoped>
.login-page {
  box-sizing: border-box;
  min-height: 100vh;
  min-height: 100svh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 24px 26px;
  background:
    radial-gradient(900px 560px at 16% 6%, rgba(0, 137, 115, .38), transparent 60%),
    radial-gradient(760px 520px at 88% 96%, rgba(0, 65, 58, .72), transparent 58%),
    radial-gradient(rgba(255, 255, 255, .055) 1px, transparent 1px),
    linear-gradient(160deg, #0b2c26 0%, #00443b 52%, #062a24 100%);
  background-size: auto, auto, 24px 24px, auto;
  font-family: "PingFang SC", "Microsoft YaHei", "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  color: #191c1e;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.login-page *, .login-page *::before, .login-page *::after { box-sizing: border-box; }
.hero { text-align: center; margin-bottom: 26px; }
.hero-mark {
  width: 46px;
  height: 46px;
  margin: 0 auto 13px;
  border-radius: 13px;
  background: #fff;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .28);
  display: grid;
  place-items: center;
  font-size: 21px;
  font-weight: 500;
  color: #005043;
}
.hero-name {
  margin: 0;
  font-size: 22px;
  font-weight: 500;
  color: #fff;
  letter-spacing: 1px;
  text-shadow: 0 1px 6px rgba(0, 0, 0, .38);
}
.hero-sub {
  margin: 7px 0 0;
  font-size: 10.5px;
  letter-spacing: 2.6px;
  color: rgba(255, 255, 255, .6);
}
.login-card {
  width: 430px;
  max-width: 100%;
  padding: 26px 34px 22px;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 20px 50px -14px rgba(0, 0, 0, .5), 0 2px 8px rgba(0, 0, 0, .16);
}
.card-heading { border-bottom: 1px solid #e2e8e7; margin-bottom: 22px; }
.card-heading h2 {
  position: relative;
  display: inline-block;
  margin: 0;
  padding: 0 1px 12px;
  color: #006d5b;
  font-size: 13.5px;
  font-weight: 500;
}
.card-heading h2::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: #006d5b;
  border-radius: 2px 2px 0 0;
}
.mobile-intro { display: none; }
form { display: flex; flex-direction: column; }
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 15px; }
.field-label { font-size: 12px; color: #424750; }
input {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #dcdcdc;
  border-radius: 6px;
  background: #fff;
  color: #191c1e;
  font: inherit;
  font-size: 14px;
  transition: border-color .16s, box-shadow .16s;
}
input::placeholder { color: #a5ada8; }
input:hover { border-color: #7ac6b5; }
input:focus { border-color: #006d5b; box-shadow: 0 0 0 2px #d3ece6; outline: none; }
input:disabled { background: #f7f9f8; color: #6b7570; }
.submit-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 40px;
  margin-top: 5px;
  border: 1px solid #006d5b;
  border-radius: 6px;
  background: #006d5b;
  color: #fff;
  font: inherit;
  font-size: 14px;
  cursor: pointer;
  transition: background .16s, border-color .16s;
}
.submit-btn:hover { background: #005043; border-color: #005043; }
.submit-btn:active { background: #00413a; }
.submit-btn:disabled { cursor: wait; background: #7ac6b5; border-color: #7ac6b5; }
button:focus-visible { outline: 2px solid #008973; outline-offset: 3px; }
.form-error {
  margin: 0 0 15px;
  padding: 10px 12px;
  border: 1px solid #f3cfcc;
  border-left: 3px solid #ba1a1a;
  border-radius: 6px;
  background: #fbedec;
  color: #ba1a1a;
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.card-note { margin: 14px 0 0; font-size: 11px; line-height: 1.7; color: #6b7570; text-align: center; }
.switch { margin: 16px 0 0; padding-top: 14px; border-top: 1px dashed #e2e8e7; text-align: center; color: #6b7570; font-size: 12px; }
.switch-link { padding: 2px; border: 0; background: transparent; color: #006d5b; font: inherit; cursor: pointer; }
.switch-link:hover { text-decoration: underline; }
.switch-link:disabled { opacity: .5; cursor: wait; }
.stage-foot { margin-top: 22px; text-align: center; font-size: 11.5px; color: rgba(255, 255, 255, .7); line-height: 1.9; text-shadow: 0 1px 4px rgba(0, 0, 0, .55); }
.stage-foot p { margin: 0; }
.separator { opacity: .45; margin: 0 7px; }
.loading-spinner { width: 14px; height: 14px; border: 2px solid rgba(255, 255, 255, .4); border-top-color: #fff; border-radius: 50%; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (max-width: 768px) {
  .card-heading { border: 0; margin-bottom: 0; }
  .card-heading h2 { padding: 0; color: #191c1e; font-size: 17px; }
  .card-heading h2::after { display: none; }
  .mobile-intro { display: block; margin: 6px 0 18px; color: #6b7570; font-size: 12.5px; }
  input { font-size: 16px; }
}
@media (max-width: 380px) {
  .login-card { padding-right: 24px; padding-left: 24px; }
  .hero-name { font-size: 20px; }
  .hero-sub { letter-spacing: 1.8px; }
}
@media (max-height: 780px) {
  .login-page { padding-top: 24px; padding-bottom: 16px; }
  .hero { margin-bottom: 18px; }
  .hero-mark { width: 38px; height: 38px; margin-bottom: 10px; font-size: 17px; border-radius: 11px; }
  .hero-name { font-size: 19px; }
  .stage-foot { margin-top: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  input, .submit-btn { transition: none; }
  .loading-spinner { animation: none; }
}
</style>
