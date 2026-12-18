<script setup lang="ts">
import { NCard, NFlex, NInput, NButton, useMessage } from 'naive-ui';
import { ref } from 'vue'
import { getAuthToken, getReverseProxy } from '../main'

const message = useMessage();

const authToken = ref('')
const reverseProxy = ref('')

authToken.value = getAuthToken()
reverseProxy.value = getReverseProxy()

function saveAuthToken() {
    localStorage.setItem('auth_token', authToken.value)
    message.info(`Saved: ${authToken.value}`)

}

function saveReverseProxy() {
    localStorage.setItem('reverse_proxy', reverseProxy.value)
    message.info(`Saved: ${reverseProxy.value}`)
}

function saveConfigs() {
    saveAuthToken()
    saveReverseProxy()
    setTimeout(() => { window.location.reload() }, 1000);
}

</script>

<template>
    <n-card title="Config">
        <n-flex vertical>
            <n-input v-model:value="authToken" placeholder="访问密钥" />
            <n-card>{{ getAuthToken() }}</n-card>
            <n-input v-model:value="reverseProxy" placeholder="反向代理" />
            <n-card>{{ getReverseProxy() }}</n-card>
            <n-button type="primary" @click="saveConfigs">保存</n-button>
        </n-flex>
    </n-card>
</template>
