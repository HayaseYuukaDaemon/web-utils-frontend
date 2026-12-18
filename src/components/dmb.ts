import { getDMBConfigs } from "@/main";
import { SourceID } from "@/lib/types";

const dmbConfigs = getDMBConfigs()

export async function requestComic(sourceId: SourceID, comicId: string) {
    const url = `https://${dmbConfigs.host}/v1/documents/request`
    const body = {
        source: sourceId.toString(),
        source_document_id: comicId,
    }
    const response = await fetch(url, {
        method: "POST",
        headers: {authorization: `Bearer ${dmbConfigs.token}`}, 
        body: JSON.stringify(body)
    })
    if (response.status >= 300) {
        throw Error(`请求 DMB 失败: ${response.status} body: ${await response.text()}`)
    }
}
