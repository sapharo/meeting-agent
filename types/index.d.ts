// qa-agent plugin-inin $.state müqaviləsi (claude plugin validate bunu yoxlayır).

/**
 * Bu sessiyada qa-agent-in skill-i işə salınıbmı. true olanda Write/Edit/NotebookEdit
 * yalnız test fayllarına icazə verir, Read sirr fayllarını oxumur (hooks/register.ts).
 * Sessiya ərzində geri qaytarılmır.
 */
export type QaAgentQaMode = boolean

declare module 'claude-code' {
  interface PluginState {
    'qa-agent': {
      qaMode: QaAgentQaMode
    }
  }
}
