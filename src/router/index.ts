import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior(to, from, savedPosition) {
    if (
      (to.name === 'jmresolver' && from.name === 'jmviewer') ||
      (to.name === 'hitomiresolver' && from.name === 'hitomiviewer')
    ) return savedPosition ?? { top: 0 }
  },
  routes: [{
      path: '/vault',
      name: 'vault',
      component: () => import('../views/VaultView.vue')
    },{
      path: '/config',
      name: 'config',
      component: () => import('../views/ConfigView.vue')
    },{
      path: '/picvote',
      name: 'picvote',
      component: () => import('../views/PicVoteView.vue')
    },{
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('../views/NotFoundView.vue')
    },{
      path: '/jmcomic/resolver',
      name: 'jmresolver',
      component: () => import('../views/JMResolver.vue')
    },{
      path: '/jmcomic/viewer',
      name: 'jmviewer',
      component: () => import('../views/JMViewer.vue')
    },{
      path: '/hitomi/search',
      name: 'hitomisearch',
      component: () => import('../views/HitomiSearch.vue')
    },{
      path: '/hitomi/resolver',
      name: 'hitomiresolver',
      component: () => import('../views/HitomiResolver.vue')
    },{
      path: '/hitomi/viewer',
      name: 'hitomiviewer',
      component: () => import('../views/HitomiViewer.vue')
    },{
      path: '/dmb/viewer',
      name: 'dmbviewer',
      component: () => import('../views/DMBViewer.vue')
    }
  ],
})

export default router
