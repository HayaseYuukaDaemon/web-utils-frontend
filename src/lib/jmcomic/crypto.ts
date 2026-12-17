import { ecb } from '@noble/ciphers/aes.js'
import { md5 } from '@noble/hashes/legacy.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

export function md5Hex(value: string): string {
  return bytesToHex(md5(utf8ToBytes(value)))
}

export function decryptPayload(data: string, timestamp: string, secret: string): unknown {
  const ciphertext = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  // 与 Go resolver 一致，密钥是十六进制文本的 32 个字节。
  const key = utf8ToBytes(md5Hex(timestamp + secret))
  const plaintext = ecb(key).decrypt(ciphertext)
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext))
}
