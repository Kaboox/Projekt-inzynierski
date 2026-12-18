# Integracja z Jirą (wspólny standard zespołu)

Wszystkie modele łączą się z Jira Cloud tak samo: wbudowany **REST Connector** Camundy
(`io.camunda:http-json:1`), Jira REST API v2, logowanie Basic (e-mail + token API).
Dane dostępowe są **sekretami silnika**, nigdy zmiennymi procesu (zmienne widać w Operate).

| Sekret | Przykład | Używają |
|---|---|---|
| `JIRA_BASE_URL` | `https://zespol.atlassian.net` | wszystkie |
| `JIRA_EMAIL` | adres konta w Jirze | wszystkie |
| `JIRA_API_TOKEN` | token z https://id.atlassian.com/manage-profile/security/api-tokens | wszystkie |
| `JIRA_PROJECT_KEY` | `SCRUM` | Design Handoff, testy smoke |
| `JIRA_DONE_TRANSITION_ID` | `31` (id przejścia do „Gotowe” w projekcie) | Design Handoff |

W Camunda 8 Run sekrety connectorów ustawia się jako zmienne środowiskowe o tych nazwach
przed uruchomieniem Camundy. Tokenu nie wpisuje się do modeli, skryptów ani repozytorium.

Modele z integracją:
- `Poziom_3_Hubert/poziom3_design_handoff_jira_demo.bpmn` (+ formularze w `Poziom_3_Hubert/formularze/`)
- `Poziom_3_Kacper/poziom3_pobranie_zgloszenia_jira.bpmn` (przy starcie podaje się tylko `issueKey` i `transitionId`)
- `Poziom_3_Marek/poziom3_testy_smoke.bpmn`

## Design Handoff na demo

Komunikat o gotowym buildzie (`BuildGotowy`) wysyła się ręcznie, z kluczem epiku jako kluczem korelacji.
To celowy wyjątek: pozostałe modele dopasowują komunikaty po `wydanieId`, a wersja demonstracyjna
nie ma tej zmiennej, więc wiąże build z epikiem w Jirze (`epicKey`).

```bash
curl -u demo:demo -H 'Content-Type: application/json' -d '{"name":"BuildGotowy","correlationKey":"SCRUM-12"}' http://localhost:8080/v2/messages/publication
```
