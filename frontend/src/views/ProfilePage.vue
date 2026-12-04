<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useRouter } from "vue-router";
import AppIcon from "../components/AppIcon.vue";
import { assignmentAPI, authAPI } from "../api";
import { readPlatformCredentials, writePlatformCredentials, type AssignmentPlatform, type PlatformCredentials } from '../platformCredentials';

const router = useRouter();
const user = ref<any>(null);
const loading = ref(true);

// 编辑状态
const editing = ref(false);
const saving = ref(false);
const saveError = ref("");
const saveOk = ref(false);
const form = ref({ college: "", major: "", grade: "" });
const platforms = [{ id: 'chaoxing' as const, label: '学习通' }, { id: 'smartestu' as const, label: '数你最灵' }];
const savedAccounts = ref<PlatformCredentials>({});
const accountForms = ref<Record<AssignmentPlatform, { username: string; password: string }>>({ chaoxing: { username: '', password: '' }, smartestu: { username: '', password: '' } });
const accountMessage = ref('');
const yuketangLogin = ref<'idle' | 'pending' | 'ready' | 'failed'>('idle');
const yuketangMessage = ref('');
const yuketangEnabled = ref(false);
const yuketangBusy = ref(false);
async function refreshYuketangStatus() {
  try { const status = (await assignmentAPI.yuketangAvailability()).data; yuketangLogin.value = status.login; yuketangEnabled.value = status.enabled; }
  catch { yuketangMessage.value = '无法获取雨课堂登录状态'; }
}
async function startYuketangLogin() {
  if (yuketangBusy.value) return;
  yuketangBusy.value = true; yuketangMessage.value = '';
  try {
    await assignmentAPI.yuketangLogin();
    yuketangLogin.value = 'pending';
    yuketangMessage.value = '请在本机打开的浏览器窗口中完成雨课堂登录，完成后点击“检查登录状态”。';
  } catch (error: any) { yuketangMessage.value = error?.response?.data?.message || '无法打开雨课堂登录窗口'; }
  finally { yuketangBusy.value = false; }
}
function saveAccount(platform: AssignmentPlatform) {
  const form = accountForms.value[platform];
  if (!form.username.trim() || !form.password) { accountMessage.value = '请填写完整账号和密码'; return; }
  try {
    const next = { ...savedAccounts.value, [platform]: { username: form.username.trim(), password: form.password } };
    writePlatformCredentials(user.value.id, next); savedAccounts.value = next; form.password = '';
    accountMessage.value = '账号已保存在当前浏览器';
  } catch { accountMessage.value = '保存失败，请检查浏览器存储设置'; }
}
function deleteAccount(platform: AssignmentPlatform) {
  try {
    const next = { ...savedAccounts.value }; delete next[platform];
    writePlatformCredentials(user.value.id, next); savedAccounts.value = next;
    accountForms.value[platform] = { username: '', password: '' }; accountMessage.value = '账号已从当前浏览器删除';
  } catch { accountMessage.value = '删除失败，请检查浏览器存储设置'; }
}

const profileCompleted = () =>
  Boolean(user.value?.college || user.value?.major || user.value?.grade);

onMounted(async () => {
  try {
    const res = await authAPI.me();
    user.value = res.data;
    savedAccounts.value = readPlatformCredentials(res.data.id);
    for (const platform of platforms) accountForms.value[platform.id].username = savedAccounts.value[platform.id]?.username || '';
    void refreshYuketangStatus();
  } catch {
    /* 未登录时由路由守卫处理 */
  } finally {
    loading.value = false;
  }
});

function startEdit() {
  form.value = {
    college: user.value?.college ?? "",
    major: user.value?.major ?? "",
    grade: user.value?.grade ?? "",
  };
  saveError.value = "";
  saveOk.value = false;
  editing.value = true;
}

async function saveProfile() {
  if (saving.value) return;
  saving.value = true;
  saveError.value = "";
  saveOk.value = false;
  try {
    const res = await authAPI.updateProfile(form.value);
    user.value = { ...user.value, ...res.data };
    editing.value = false;
    saveOk.value = true;
  } catch (err: any) {
    saveError.value = err.response?.data?.message || "保存失败，请稍后再试";
  } finally {
    saving.value = false;
  }
}

function logout() {
  if (!confirm("确定退出登录吗？")) return;
  localStorage.removeItem("token");
  router.push("/login");
}
</script>

<template>
  <div class="page">
    <header class="page-header"><h2>个人中心</h2></header>

    <!-- 加载骨架 -->
    <div v-if="loading" class="profile-card card-surface skeleton" style="height: 220px" aria-busy="true" />

    <template v-else-if="user">
      <div class="profile-card card-surface">
        <div class="avatar">{{ user.username?.charAt(0) || "?" }}</div>
        <div class="name">{{ user.username || "未设置姓名" }}</div>
        <div class="id-badge">学号 {{ user.student_id }}</div>

        <!-- 学院 / 专业 / 年级 -->
        <div class="info-list">
          <div class="info-row">
            <span class="info-label">学院</span>
            <span class="info-value" :class="{ empty: !user.college }">{{ user.college || "未填写" }}</span>
          </div>
          <div class="info-row">
            <span class="info-label">专业</span>
            <span class="info-value" :class="{ empty: !user.major }">{{ user.major || "未填写" }}</span>
          </div>
          <div class="info-row">
            <span class="info-label">年级</span>
            <span class="info-value" :class="{ empty: !user.grade }">{{ user.grade || "未填写" }}</span>
          </div>
        </div>

        <!-- 编辑按钮 / 编辑表单 -->
        <button v-if="!editing" class="btn btn-outline edit-btn" @click="startEdit">
          <AppIcon name="edit" :size="14" />
          {{ profileCompleted() ? "编辑信息" : "完善信息" }}
        </button>

        <div v-else class="edit-panel">
          <label class="field">
            <span class="field-label">学院</span>
            <input v-model="form.college" placeholder="如：计算机学院" maxlength="100" />
          </label>
          <label class="field">
            <span class="field-label">专业</span>
            <input v-model="form.major" placeholder="如：软件工程" maxlength="100" />
          </label>
          <label class="field">
            <span class="field-label">年级</span>
            <input v-model="form.grade" placeholder="如：2024 级" maxlength="20" />
          </label>
          <p v-if="saveError" class="save-error" role="alert">{{ saveError }}</p>
          <div class="edit-actions">
            <button class="btn btn-ghost" :disabled="saving" @click="editing = false">取消</button>
            <button class="btn btn-primary" :disabled="saving" @click="saveProfile">
              {{ saving ? "保存中…" : "保存" }}
            </button>
          </div>
        </div>

        <p v-if="saveOk" class="save-ok">
          <AppIcon name="check" :size="14" /> 已保存，AI 助手可以读取这些信息了
        </p>
      </div>

      <section id="assignment-accounts" class="settings-links" aria-label="作业平台账号">
        <h3>作业平台账号</h3>
        <p>账号和密码以明文保存在当前浏览器，同一设备上的其他使用者或脚本可能读取。请勿在公共设备使用；清除浏览器数据会删除账号。</p>
        <form v-for="platform in platforms" :key="platform.id" class="account-form" @submit.prevent="saveAccount(platform.id)">
          <strong>{{ platform.label }} · {{ savedAccounts[platform.id] ? '已配置' : '未配置' }}</strong>
          <label>账号<input v-model="accountForms[platform.id].username" autocomplete="off" /></label>
          <label>密码<input v-model="accountForms[platform.id].password" type="password" autocomplete="new-password" :placeholder="savedAccounts[platform.id] ? '输入密码以更新' : ''" /></label>
          <div><button class="btn btn-primary" type="submit">保存</button> <button v-if="savedAccounts[platform.id]" class="btn btn-outline" type="button" @click="deleteAccount(platform.id)">删除账号</button></div>
        </form>
        <div class="account-form">
          <strong>雨课堂 · {{ yuketangLogin === 'ready' ? '已登录' : yuketangLogin === 'pending' ? '等待登录' : yuketangLogin === 'failed' ? '登录失败' : '未登录' }}</strong>
          <p v-if="!yuketangEnabled">此账号尚未获得本机雨课堂访问权限，请联系本机管理员配置。</p>
          <p v-else>在本机浏览器完成登录，密码不会输入 UniFlow。登录状态仅供获准的 UniFlow 账号使用。</p>
          <div><button class="btn btn-primary" type="button" :disabled="!yuketangEnabled || yuketangBusy || yuketangLogin === 'pending'" @click="startYuketangLogin">{{ yuketangLogin === 'ready' ? '重新登录' : '登录雨课堂' }}</button> <button class="btn btn-outline" type="button" @click="refreshYuketangStatus">检查登录状态</button></div>
          <p v-if="yuketangMessage" role="status">{{ yuketangMessage }}</p>
        </div>
        <p v-if="accountMessage" role="status">{{ accountMessage }}</p>
      </section>
      <section class="settings-links" aria-label="账户与管理">
        <h3>账户与管理</h3>
        <router-link to="/courses"><span>课程管理</span><span>›</span></router-link>
        <router-link to="/admin/resources"><span>资料管理</span><span>›</span></router-link>
        <div class="unavailable"><span>学习偏好</span><small>尚未接入</small></div>
      </section>
      <button class="btn btn-danger btn-lg logout" @click="logout">退出登录</button>
    </template>

    <div v-else class="empty-state card-surface">
      <span class="empty-icon"><AppIcon name="user" :size="30" /></span>
      <div class="empty-title">登录状态已失效</div>
      <router-link class="empty-action" to="/login">重新登录</router-link>
    </div>
  </div>
</template>

<style scoped>
.account-form{display:grid;gap:10px;padding:16px 0;border-bottom:1px solid var(--border)}
.account-form label{display:grid;gap:4px;font-size:13px}.account-form input{width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text)}
.settings-links p{font-size:13px;color:var(--text-secondary)}
.page { max-width: 680px; margin: 0 auto; padding: var(--space-4); }
.empty-icon {
  width: 56px;
  height: 56px;
  margin: 0 auto var(--space-3);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-2);
  color: var(--text-tertiary);
  border-radius: var(--radius-lg);
}
.profile-card {
  text-align: center;
  padding: var(--space-6);
}
.avatar {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--brand), oklch(0.6 0.11 285));
  color: white;
  font-size: 26px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto var(--space-3);
  box-shadow: 0 4px 12px oklch(0.55 0.13 262 / 0.2);
}
.name { font-size: 18px; font-weight: 650; margin-bottom: var(--space-1); }
.id-badge {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--surface-2);
  border: 1px solid var(--border);
  padding: 2px var(--space-3);
  border-radius: 999px;
  font-variant-numeric: tabular-nums;
}

/* 信息列表 */
.info-list {
  text-align: left;
  max-width: 360px;
  margin: var(--space-4) auto 0;
  border-top: 1px solid var(--border);
}
.info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.info-label { font-size: 13px; color: var(--text-tertiary); flex-shrink: 0; }
.info-value { font-size: 14px; font-weight: 500; color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.info-value.empty { color: var(--text-tertiary); font-weight: 400; }

/* 编辑 */
.edit-btn { margin-top: var(--space-4); }
.edit-panel {
  margin-top: var(--space-4);
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: var(--space-4);
}
.field { display: flex; flex-direction: column; gap: var(--space-1); }
.field-label { font-size: 13px; font-weight: 500; color: var(--text-secondary); }
.edit-panel input {
  padding: 9px var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: 14px;
  font-family: inherit;
  background: var(--surface);
  color: var(--text);
  transition: border-color var(--duration-fast) var(--ease-out), box-shadow var(--duration-fast) var(--ease-out);
}
.edit-panel input:focus {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-soft);
  outline: none;
}
.save-error {
  color: var(--danger);
  font-size: 13px;
  background: var(--danger-soft);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  margin: 0;
}
.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-1);
}
.save-ok {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: var(--space-4);
  font-size: 13px;
  font-weight: 600;
  color: var(--success);
  background: var(--success-soft);
  padding: var(--space-2) var(--space-3);
  border-radius: 999px;
}

.logout { display: block; width: 100%; margin-top: var(--space-4); }
.page{max-width:1100px;padding:28px 32px 80px}.profile-card{text-align:left;border-radius:8px}.avatar{margin:0 0 12px;background:var(--brand);box-shadow:none}.info-list{max-width:none;margin:18px 0 0}.settings-links{margin-top:16px;padding:18px 24px;background:var(--surface);border:1px solid var(--border);border-radius:8px}.settings-links h3{font-size:15px;margin:0 0 8px}.settings-links a,.settings-links .unavailable{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid var(--border);color:var(--text);text-decoration:none;font-size:13px}.settings-links .unavailable{border:0;color:var(--text-secondary)}.settings-links small{color:var(--text-tertiary)}@media(max-width:760px){.page{padding:20px 16px 90px}}
</style>
