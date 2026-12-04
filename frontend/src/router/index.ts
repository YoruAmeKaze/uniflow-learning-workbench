/* 路由配置 */
import { createRouter, createWebHistory } from "vue-router";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/learning" },
    { path: "/learning", name: "learning", component: () => import("../views/LearningWorkbench.vue"), meta: { title: "学习工作台" } },
    { path: "/plans", name: "plans", component: () => import("../views/PlanPage.vue"), meta: { title: "AI 学习规划" } },
    { path: "/schedule", name: "schedule", component: () => import("../views/SchedulePage.vue"), meta: { title: "日程" } },
    { path: "/tasks", name: "tasks", component: () => import("../views/TaskPage.vue"), meta: { title: "课程与任务" } },
    { path: "/resources", name: "resources", component: () => import("../views/ResourcePage.vue"), meta: { title: "学习资料库" } },
    { path: "/admin/resources", name: "admin-resources", component: () => import("../views/AdminResourcePage.vue"), meta: { title: "资料管理" } },
    {
      path: "/notifications",
      name: "notifications",
      component: () => import("../views/NotificationPage.vue"),
      meta: { title: "通知" },
    },
    {
      path: "/courses",
      name: "courses",
      component: () => import("../views/CoursePage.vue"),
      meta: { title: "课表" },
    },
    {
      path: "/profile",
      name: "profile",
      component: () => import("../views/ProfilePage.vue"),
      meta: { title: "个人中心" },
    },
    {
      path: "/login",
      name: "login",
      component: () => import("../views/LoginPage.vue"),
      meta: { title: "登录" },
    },
  ],
});

// 路由守卫：未登录跳登录页
router.beforeEach((to) => {
  const token = localStorage.getItem("token");
  if (to.name !== "login" && !token) {
    return { name: "login" };
  }
});

export default router;
