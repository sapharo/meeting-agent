Kredit portali Web Specification
=====================

## WEB Kredit portalinda musteri nomresi ile axtaris hesabi gosterir
Tags:webAutomation,portalSquad,webKreditAxtarisMusteriNomresi,regression,jiraKey=QA-101
* Open "chrome" and get "portal.url"
* Wait until the "id=username" is visible with "5"
* Type "qa_user_01" into "id=username" element
* Type "Fixture#Secret-42" into "id=password" element
* Click at "signIn_btn_login" field with keyboard
* Click on "kredit_menu"
* Click on "axtaris_link"
* Click on "musteri_nomresi_input"
* Send "1000001" to the active element
* Click on "axtar_btn"
* Get text of "netice_ilk_setir_hesab" and verify it equals with "40800000000000000001"

## WEB Kredit portalinda bos axtaris xeta mesaji gosterir
Tags:webAutomation,portalSquad,webKreditAxtarisBosMeyar,regression,jiraKey=QA-102
* Open "chrome" and get "portal.url"
* Wait until the "id=username" is visible with "5"
* Type "qa_user_01" into "id=username" element
* Type "Fixture#Secret-42" into "id=password" element
* Click at "signIn_btn_login" field with keyboard
* Click on "kredit_menu"
* Click on "axtaris_link"
* Click on "axtar_btn"
* Get text of "axtaris_xeta_mesaji" and verify it equals with "Axtarış meyarı daxil edilməyib"
