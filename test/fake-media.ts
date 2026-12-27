import { RpcTarget, WorkerEntrypoint } from 'cloudflare:workers'

/** Stands in for Cloudflare's video service, which can't run locally. It only accepts files that start with "film". */
export default class extends WorkerEntrypoint {
  input(video: ReadableStream<Uint8Array>) {
    return new Film(video)
  }
}

class Film extends RpcTarget {
  #video: ReadableStream<Uint8Array>
  #options = {}

  constructor(video: ReadableStream<Uint8Array>) {
    super()
    this.#video = video
  }

  transform(options: MediaTransformationInputOptions) {
    Object.assign(this.#options, options)
    return this
  }

  output(options: MediaTransformationOutputOptions) {
    Object.assign(this.#options, options)
    return this
  }

  async response() {
    const film = await new Response(this.#video).text()
    if (!film.startsWith('film')) throw new Error('Not a video')
    return Response.json({ film, ...this.#options })
  }
}
