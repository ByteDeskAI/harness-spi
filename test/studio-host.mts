// In-memory SEP-1865 host. Only Studio's SDK import is redirected here.
interface ToolCall { readonly name: string; readonly arguments: object }
interface HostResponse { readonly structuredContent?: object; readonly content?: readonly object[] }
type Listener = (payload: object) => void;

export const effects: unknown[] = [];
export function applyDocumentTheme(theme: string): void { effects.push(theme); }
export function applyHostFonts(fonts: string): void { effects.push(fonts); }
export function applyHostStyleVariables(variables: object): void { effects.push(variables); }

export class App {
  static current: App;
  static offline = false;
  ontoolinput!: Listener;
  ontoolresult!: Listener;
  onhostcontextchanged!: Listener;
  readonly calls: ToolCall[] = [];
  readonly responses = new Map<string, HostResponse | Error>();
  constructor() { App.current = this; }
  async connect(): Promise<void> { if (App.offline) throw new Error('offline'); }
  getHostContext(): object { return { theme: 'dark' }; }
  getHostCapabilities(): object { return { message: {}, updateModelContext: {} }; }
  async updateModelContext(payload: object): Promise<void> { effects.push(payload); }
  async sendMessage(payload: object): Promise<void> { effects.push(payload); }
  async callServerTool(call: ToolCall): Promise<HostResponse> {
    this.calls.push(call);
    const response = this.responses.get(call.name);
    if (response instanceof Error) throw response;
    return response ?? { structuredContent: {} };
  }
}
