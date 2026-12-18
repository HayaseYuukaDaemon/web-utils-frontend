import './assets/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'

export function getCookie(name: string) {
    const prefix = encodeURIComponent(name) + '='
    const cookie = document.cookie
        .split('; ')
        .find(row => row.startsWith(prefix))
    return cookie
        ? decodeURIComponent(cookie.slice(prefix.length))
        : ''
}

export function getAuthToken(){
    return localStorage.getItem('auth_token') || ''
}

export { getReverseProxy } from './lib/reverse-proxy'

export interface DMBConfigs {
    host: string,
    token: string,
}

export function getDMBConfigs(): DMBConfigs {
    return {
        host: localStorage.getItem('dmb_host') || '', 
        token: localStorage.getItem('dmb_token') || ''
    }
}

export async function authFetch(
    path: string,
    init: RequestInit = {},
) {
    const authToken = getAuthToken()
    const headers = new Headers(init.headers)
    if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`)
    }
    const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '')
    return await fetch(`${apiBase}${path}`, { ...init, headers })
}

const app = createApp(App)

app.use(createPinia())
app.use(router)

app.mount('#app')
