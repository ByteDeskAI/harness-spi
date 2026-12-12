export interface VoiceSample {
  id: string;
  priority: number;
  standard: string;
  output: string;
  changes: readonly string[];
  words: number;
  response: string;
}
export interface VoiceFixture {
  title: string;
  input: string;
  request: string;
  samples: readonly VoiceSample[];
}

export function consumerSnippet(example: VoiceFixture): string {
  return `import { HarnessSpiClient } from './lib/client.mts'

const voice = new HarnessSpiClient().singleton('voice-profile@0.1', {
  contractRange: '^0.1.0',
  requiredFeatures: ['transform-text'],
})
const response = await voice.invoke('transform-text', {
  text: ${JSON.stringify(example.input)},
})`;
}
