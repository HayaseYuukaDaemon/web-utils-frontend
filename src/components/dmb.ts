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

export interface DMBPage {
    documentId: number
    index: number
    getBlob(signal: AbortSignal): Promise<Blob>
}

export interface DMBDocument {
    documentId: number
    title: string
    pages: DMBPage[]
}

async function getBlob(this:DMBPage, signal: AbortSignal): Promise<Blob> {
    const url = `https://${dmbConfigs.host}/v1/documents/${this.documentId}/pages/${this.index}`
    const response = await fetch(url, {
        signal: signal,
        method: "GET",
        headers: {authorization: `Bearer ${dmbConfigs.token}`},
    })
    if (response.status >= 300) {
        throw Error(`请求 DMB 失败: ${response.status} body: ${await response.text()}`)
    }
    return response.blob()
}

export async function getComic(dmbId:number) :Promise<DMBDocument> {
    const url = `https://${dmbConfigs.host}/v1/documents/${dmbId}`
    const response = await fetch(url, {
        method: "GET",
        headers: {authorization: `Bearer ${dmbConfigs.token}`},
    })
    if (response.status >= 300) {
        throw Error(`请求 DMB 失败: ${response.status} body: ${await response.text()}`)
    }
    const data = await response.json()
    const pages: DMBPage[] = []
    for (const page of data.pages) {
        pages.push({
            index: page.index,
            documentId: data.document_id,
            getBlob: getBlob
        })
    }
    return {
        documentId: data.document_id,
        pages: pages,
        title: data.title
    }
}
