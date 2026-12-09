// qa-agent plugin-inin $.state müqaviləsi (claude plugin validate bunu yoxlayır).

/**
 * Bu sessiyada qa-agent-in skill-i işə salınıbmı. true olanda Write/Edit/NotebookEdit
 * yalnız test fayllarına icazə verir, Read sirr fayllarını oxumur (hooks/register.ts).
 * Sessiya ərzində geri qaytarılmır.
 */
export type QaAgentQaMode = boolean

/**
 * QA rejimində agent fayl yazıb, istifadəçi isə hələ "təsdiq" yazmayıb. true olanda test
 * runner-ləri bloklanır: testlər agentin yazdığı kodu icra edir. Yalnız istifadəçinin öz
 * prompt-u ("təsdiq") ilə false olur.
 */
export type QaAgentReviewPending = boolean

/**
 * İstifadəçinin son "təsdiq" anındakı repo vəziyyəti: commit olunmamış faylların yolu, ölçüsü və
 * dəyişmə vaxtı (sıralanmış mətn). Testlər yalnız vəziyyət o vaxtdan dəyişməyibsə işə düşür.
 * "once": vəziyyəti bilmək olmadı, təsdiq yalnız bir işə salma üçün keçərlidir.
 */
export type QaAgentConfirmedSnapshot = string

declare module 'claude-code' {
  interface PluginState {
    'qa-agent': {
      qaMode: QaAgentQaMode
      reviewPending: QaAgentReviewPending
      confirmedSnapshot: QaAgentConfirmedSnapshot
    }
  }
}
