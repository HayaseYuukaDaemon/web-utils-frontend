<script setup lang="ts">
import { NCard, NFlex, NInput, NButton, useMessage } from 'naive-ui';
import { ref } from 'vue'
import { getAuthToken, getReverseProxy, getDMBConfigs } from '../main'

const message = useMessage();

const authToken = ref('')
const reverseProxy = ref('')
const dmbHost = ref('')
const dmbToken = ref('')

authToken.value = getAuthToken()
reverseProxy.value = getReverseProxy()
const dmbConfigs = getDMBConfigs()
dmbHost.value = dmbConfigs.host
dmbToken.value = dmbConfigs.token

function saveConfigs() {
    localStorage.setItem('auth_token', authToken.value)
    localStorage.setItem('reverse_proxy', reverseProxy.value)
    localStorage.setItem('dmb_host', dmbHost.value)
    localStorage.setItem('dmb_token', dmbToken.value)
    message.info(`Saved`)
    setTimeout(() => { window.location.reload() }, 1000);
}

</script>

<template>
    <n-card title="Config">
        <n-flex vertical>
            <n-input v-model:value="authToken" placeholder="访问密钥" />
            <n-input v-model:value="reverseProxy" placeholder="反向代理" />
            <n-input v-model:value="dmbHost" placeholder="DMB 后端域名" />
            <n-input v-model:value="dmbToken" placeholder="DMB Token" />
            <n-button type="primary" @click="saveConfigs">保存</n-button>
        </n-flex>
    </n-card>
</template>
