import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior(to, from, savedPosition) {
    if (to.name === 'jmresolver' && from.name === 'jmviewer') return savedPosition ?? { top: 0 }
  },
  routes: [{
      path: '/vault',
      name: 'vault',
      component: () => import('../views/VaultView.vue')
    },{
      path: '/auth',
      name: 'auth',
      component: () => import('../views/AuthView.vue')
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
    }
  ],
})

export default router
