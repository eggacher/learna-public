/** 给受控替身打明确的 fake 标记，门禁可验证链路且不冒充真实供应商调用。 */
import { observeCall } from '@server/llm'
import type { ClassifierPort } from '../classification.port'
import type { GeneratorPort } from '../generator.port'

export function observeFakeClassifier(classifier: ClassifierPort): ClassifierPort {
  return {
    async classify(input) {
      return observeCall({
        purpose: 'classify', provider: 'fake', model: 'fake-classifier',
        requestPayload: { text: input.text, stillStuck: input.stillStuck, hasImage: input.hasImage, taskTitle: input.taskTitle },
      }, async () => {
        const value = await classifier.classify(input)
        return { value, responsePayload: { intent: value.intent, emotionLevel: value.emotionLevel, searchQuery: value.searchQuery, animationRequested: value.animationRequested } }
      })
    },
  }
}

export function observeFakeGenerator(generator: GeneratorPort): GeneratorPort {
  return {
    async generate(input, onPartial) {
      const image = input.message.image
      return observeCall({
        purpose: 'generate', provider: 'fake', model: 'fake-generator',
        requestPayload: { text: input.message.text, stillStuck: input.message.stillStuck, hasImage: input.message.hasImage },
        ...(image ? { imageRefs: [{ mimeType: image.mimeType, bytes: Buffer.byteLength(image.base64, 'base64') }] } : {}),
      }, async () => {
        const value = await generator.generate(input, onPartial)
        return { value, responsePayload: { text: value.text, fullSolution: value.fullSolution ?? null } }
      })
    },
  }
}
