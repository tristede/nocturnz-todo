# NZ Todo · Phase 1 MCP

La preuve de concept tourne localement avec le SDK MCP officiel et les émulateurs Firebase Auth et Firestore. Le socle Firebase de test distant est prêt sur Spark. Le serveur Cloud Run et ses essais dans ChatGPT restent à réaliser après accord. Le bac à sable ne dépend ni de la PWA de production ni de ses données.

## Préparation distante · 15 décembre 2026

| Étape | Résultat observé |
| --- | --- |
| Projet Firebase | [`nz-todo-mcp-sandbox`](https://console.firebase.google.com/project/nz-todo-mcp-sandbox/overview) créé. Cloud Billing confirme qu’aucun compte de facturation n’est lié et que la facturation est désactivée. |
| Firestore | Base `(default)` créée en mode natif, édition Standard à `europe-west1`. La restauration à un instant donné est désactivée. Les règles du bac à sable ont été publiées. Une requête Firestore sans authentification renvoie `403 PERMISSION_DENIED`. |
| Firebase Authentication | Firebase Auth standard initialisé depuis la console sur Spark. Le compte fictif `sandbox-owner` est actif. Il n’a pas d’adresse email ni de fournisseur de connexion. L’activation d’Identity Platform via API a été refusée faute de facturation et n’est pas nécessaire pour cet UID. |
| IAM | Le compte d’exécution `nz-mcp-runtime` a le seul rôle explicite `McpSandboxRuntime` sur le projet. Les six droits Firestore et Firebase Auth sont détaillés à la section 5. Aucune clé de compte de service n’a été créée. |
| Cloud Run, secrets et budget | En attente de l’accord de facturation. Cloud Run, Cloud Build, Artifact Registry et Secret Manager n’ont pas été configurés. Le budget projet sera configuré avant le premier build distant. |
| Auth0 | Le tableau de bord demande une connexion. Le tenant, les deux clients OAuth et l’association au UID Firebase restent à configurer. |
| ChatGPT web et iOS | Le formulaire **Ajouter un serveur MCP personnalisé** a été ouvert dans l’espace web. Le mode **OAuth** y est disponible. La création du plugin, les tests de lecture et d’écriture depuis ChatGPT et l’essai iOS restent à faire après publication de l’endpoint de test. |

### Divergence Git et version publique

Le commit du `main` local et celui du `main` GitHub coïncident à `096d94f` avec zéro commit d’écart. La divergence se trouve dans la copie de travail locale. Le relevé du 15 décembre compte 11 fichiers suivis modifiés (792 ajouts et 221 suppressions) et 19 fichiers Todo non suivis, hors rapport et code MCP. Cela couvre notamment l’interface et la navigation, la carte Paris, le store, les règles et le service worker. La comparaison HTTP du build de la copie locale à la version publique `1797291037272` confirme les mêmes fichiers JS et CSS une fois le numéro de build normalisé. Ce contrôle ne compare pas les règles Firestore publiées. Les évolutions locales ont été préservées et la branche MCP reste séparée.

Le contrôle de version implémenté dans cette phase protège les éléments du bac à sable. Le store de la PWA n’utilise pas ce mécanisme pour ses tâches réelles.

## 1. Audit de l’existant

L’audit porte sur la copie locale utilisée pour la version Todo déjà en ligne. Elle comprend des évolutions Todo encore absentes de la branche GitHub principale. Cette branche de revue publie les seuls fichiers de la phase MCP.

| Périmètre | Fonctionnement inspecté | Conséquence pour le MCP |
| --- | --- | --- |
| Interface | PWA JavaScript sans framework et Vite. [app.js](../src/app.js) rend Todo, Wishlist, suivis, Focus, archives, tri et partage à partir d’un état commun. [dnd.js](../src/dnd.js) gère les déplacements et `src/categoryTree.js` la hiérarchie dans la copie auditée. | Panneau de développement séparé, avec la palette Todo. La PWA et son bundle ne dépendent pas du serveur MCP. |
| Auth | [firebase.js](../src/firebase.js) utilise Google avec popup et redirection de secours. [main.js](../src/main.js) résout l’accès au club avant d’ouvrir le store. Les cartes `access` utilisent un email normalisé, le UID Firebase sert d’identité de données. Le raccourci de développement vise les émulateurs. | Réutiliser le format UID. Le jeton d’identité Firebase de la PWA ne confère aucun droit côté MCP. |
| Modèle | `users/{uid}` stocke profil, préférences, ordre et Focus. `cats/{id}` porte type, propriétaire, membres, groupes avec `parentId` facultatif et paramètres. `tasks/{id}` référence catégorie et groupe avec auteur, invités, ordre et champs par type. | Collections et projet distincts pour le test, sans migration. |
| Partage | `access`, `quota` et `config/club` gèrent l’accès et le parrainage. `invites` porte les invitations aux catégories, tâches, suivis et amis. `friends` et `progress` lient utilisateurs et suivis. `notifs` appartient au destinataire. Une tâche invitée peut apparaître dans une catégorie virtuelle. | Les futures intégrations devront reproduire côté serveur les règles membre, invité, propriétaire et destinataire. |
| Synchronisation | [store.js](../src/store.js) combine des listeners `onSnapshot` du profil, des catégories, des tâches par catégorie et des invitations directes. `commit(S)` compare la vue et le cache courant, groupe écritures et notifications par `writeBatch`. Le SDK web garde un cache persistant multi-onglet en production. | Le bac à sable a ses propres transactions et versions. Le batch client existant ne fournit pas de verrou optimiste explicite par version. |
| Règles et tests | [firestore.rules](../firestore.rules) contrôle l’adhésion au club, les relations de partage, les champs autorisés et les opérations atomiques liées au parrainage. [rules.test.mjs](../tests/rules.test.mjs) couvre les refus et accès attendus. Les autres tests couvrent carte, suivi, cache, mise à jour et synchronisation. Les [index déclarés](../firestore.indexes.json) sont vides. | L’Admin SDK contourne les règles. Le projet MCP interdit tout accès client direct et utilise une identité IAM réservée au service. |
| Cloud Functions | [functions/index.js](../functions/index.js) exporte une fonction gen 2 en `europe-west1`. À la création de `notifs/{id}`, elle vérifie la liste push et les préférences, envoie via FCM et retire les jetons invalides. | Aucun déclencheur du Todo n’est copié. Les changements MCP n’envoient aucune notification. |
| Publication | [vite.config.js](../vite.config.js) émet `dist/version.json` et injecte le build et les assets dans le service worker. [firebase.json](../firebase.json) publie `dist` avec fallback SPA. Dans la copie auditée, `src/autoUpdate.js` attend les écritures et formulaires avant de relancer. Le projet par défaut est la production. | Déployer depuis `mcp/` sur un autre projet. L’origine séparée garde le panneau et ses cookies hors du service worker Todo. |

Sources principales de l’audit d’infrastructure. [Règles Firestore et bibliothèques serveur](https://firebase.google.com/docs/firestore/security/get-started) · [Transactions Firestore](https://firebase.google.com/docs/firestore/manage-data/transactions) · [Admin Auth](https://firebase.google.com/docs/auth/admin)

## 2. Faisabilité et hébergement

OpenAI documente les serveurs MCP distants via **Streamable HTTP** ou SSE et l’authentification OAuth. Le support MCP complet et la création de connexions personnalisées sont documentés sur **ChatGPT web, Business et Enterprise/Edu**, selon les droits de l’espace. La connexion depuis l’app mobile est indisponible. L’utilisation ultérieure d’un plugin publié depuis iOS ou Android reste à vérifier sur l’espace réel. Deep Research utilise les outils de lecture. En conversation, certaines écritures peuvent demander une confirmation ou être bloquées selon les permissions et le contexte. [Connexion MCP dans ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Configuration et test d’un plugin](https://developers.openai.com/api/docs/guides/custom-mcp-server)

| Option | Bilan |
| --- | --- |
| Cloud Functions gen 2 | HTTPS et échéance HTTP configurables. Adaptée à une petite API. Ajouter les routes OAuth et le panneau à la fonction actuelle compliquerait l’isolation. Un rewrite via Firebase Hosting a une limite de 60 s. [Fonctions HTTP](https://firebase.google.com/docs/functions/http-events) · [Limite Hosting](https://firebase.google.com/docs/hosting/serverless-overview) |
| **Cloud Run dans un projet Firebase dédié** | Un seul service Node pour `/mcp`, les métadonnées et le panneau. HTTPS fourni par Google, processus sans état, zéro instance au repos et compte d’exécution dédié. Le transport renvoie du JSON sur Streamable HTTP, sans session persistante. [HTTPS Cloud Run](https://cloud.google.com/run/docs/triggering/https-request) · [Transport MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) |
| Node.js auto-hébergé | Même code avec reverse proxy HTTPS. Il faudrait gérer certificats, disponibilité, mises à jour et identité de charge pour Firebase. Un tunnel peut servir à une validation distante supervisée selon les accès du workspace. [Secure MCP Tunnel](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |

**Auth0** fournit le serveur d’autorisation. Le flux distant prévu utilise Authorization Code avec PKCE S256, un client ChatGPT préinscrit, une audience égale à l’URL complète `/mcp` et les métadonnées RFC 9728. Configurer le profil de compatibilité RFC 8707 chez Auth0. Le panneau utilise un client OAuth distinct. La configuration statique choisie n’exige ni DCR ni CIMD. [Autorisation MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) · [Authentification OpenAI](https://developers.openai.com/plugins/build/auth) · [Paramètre resource chez Auth0](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)

```mermaid
flowchart LR
  A[ChatGPT web] -->|OAuth Code et PKCE| B[Auth0]
  P[Navigateur développeur] -->|Client OAuth distinct| B
  A -->|HTTPS Streamable HTTP et Bearer| C[Cloud Run MCP]
  P -->|HTTPS et cookie HttpOnly| C
  C -->|JWKS et validation du jeton| B
  C -->|UID actif| F[Firebase Auth du bac à sable]
  C -->|Opérations bornées par UID| D[Firestore du bac à sable]
```

## 3. Données et autorisations

Le serveur valide la signature RS256, le JWKS de l’issuer configuré, l’audience, l’échéance et l’application OAuth attendue. Il associe ensuite le `sub` exact à un UID Firebase via une configuration serveur bijective et vérifie que le compte isolé existe et est actif. Les droits effectifs sont l’intersection des scopes OAuth et des droits configurés pour cet UID. Aucun email, UID fourni dans un appel ou droit d’admin du club ne confère cet accès. Le panneau applique en plus la condition `MCP_PANEL_UID`.

| Outil | Arguments | Autorisation |
| --- | --- | --- |
| `get_connection_status` | Aucun. Vérifie le stockage et mémorise l’heure de ce contrôle technique. | `sandbox:read` |
| `list_test_items` | `limit` de 1 à 50, curseur UUID `after` facultatif. Inclut les archives avec leur statut. | `sandbox:read` |
| `get_test_item` | UUID `id`. | `sandbox:read` |
| `create_test_item` | UUID `operationId`, titre de 1 à 120 caractères, notes facultatives de 1 200 caractères maximum. | `sandbox:read` et `sandbox:write` |
| `update_test_item` | `id`, `expectedVersion`, `operationId` et au moins un champ parmi `title` et `notes`. | Les deux scopes |
| `archive_test_item` | `id`, `expectedVersion`, `operationId`. | Les deux scopes |
| `list_recent_changes` | `limit` de 1 à 50, les plus récents d’abord. | `sandbox:read` |

- [Schémas et outils](../mcp/tools.js) et [accès aux données](../mcp/repository.js). Les schémas sont stricts, les résultats valides sont structurés et les erreurs métier ont un code stable. Aucun outil ne prend un chemin Firestore ou un UID en argument.
- Les chemins sont `mcp_sandbox_users/{uid}/items/{itemId}`, `changes/{operationId}` et `state/connection`. Chaque mutation écrit l’élément et son historique dans une seule transaction. Le journal stocke l’identifiant, l’heure serveur, l’UID, l’origine MCP, l’action et les états avant/après.
- Une nouvelle tentative avec le même `operationId` et la même intention renvoie le résultat initial sans nouvel événement. Un contenu différent avec le même UUID reçoit `operation_conflict`. Une version périmée reçoit `version_conflict`. Une saisie volontaire avec un nouvel UUID peut créer un élément identique. Un identifiant étranger renvoie `not_found`. Un élément archivé reste consultable et ses écritures sont bloquées.
- Le serveur stocke les textes tels quels et ne les exécute jamais. Le panneau les échappe, et les descripteurs MCP les identifient comme données. Un texte lu ne change jamais les scopes ou l’identité d’un appel. Utiliser uniquement des exemples fictifs. Cette phase ne détecte pas automatiquement toutes les données personnelles qu’un utilisateur pourrait saisir.
- Les endpoints publics servent le contrôle de santé, les métadonnées OAuth et l’écran de connexion. `/mcp` exige OAuth dès l’initialisation. Le panneau de lecture ne met pas de jeton dans le stockage Web. Le cookie est HttpOnly, SameSite=Lax et Secure en HTTPS, avec réévaluation du jeton et du compte côté serveur.

## 4. Essai local et tests

Prérequis locaux — Node 22 ou plus récent, Firebase CLI et un JDK compatible avec l’émulateur Firestore. Lancer les commandes l’une après l’autre depuis la racine du dépôt. Elles n’utilisent ni clé OpenAI ni compte cloud.

```sh
npm --prefix mcp ci
npm --prefix mcp run test:emulators
npm --prefix mcp run dev:local
```

Ouvrir [le panneau local](http://127.0.0.1:8091/_dev/mcp). Le bouton de connexion simule le compte autorisé via un émetteur de test sur loopback. Au démarrage, le client SDK MCP effectue un contrôle de connexion et initialise un exemple fictif avec un historique. Firebase Auth et Firestore utilisent les ports 9299 et 8280 du projet `demo-nz-todo-mcp`. Les données repartent de zéro au redémarrage. Garder cet émetteur de démonstration sur loopback.

La [suite d’intégration](../mcp/test/mcp.test.js) vérifie la négociation MCP, les sept outils, les JWT non valides, le contrôle d’origine, les comptes absents de l’allowlist ou désactivés, les scopes du compte et du jeton, les accès entre UID, les schémas, le doublon concurrent, le conflit de version, l’archivage, le journal, la pagination des éléments et la connexion PKCE du panneau contre l’émetteur simulé. Le build PWA et les suites existantes sont vérifiés séparément.

La validation locale a passé les quatre scénarios d’intégration et les 108 vérifications des règles de Todo dans leurs émulateurs respectifs. Le build PWA a réussi. Le panneau a été vérifié dans Chrome à 390 et 1 440 px pour la connexion, la consultation de l’historique et la déconnexion. L’échange OAuth Auth0 et l’appel depuis le vrai client ChatGPT restent à tester après le déploiement isolé.

## 5. Déploiement du bac à sable distant après accord

1. Réutiliser le projet Firebase dédié `nz-todo-mcp-sandbox`. Si un nouvel environnement est nécessaire, créer un projet dont l’ID commence par `nz-todo-mcp-`, créer Firestore en mode natif et initialiser Firebase Authentication standard. Avec des droits d’amorçage limités à ce projet, créer un UID de test opaque sans adresse ni profil réel. Le compte de service MCP dispose seulement du droit de lecture des utilisateurs. Lier la facturation du projet de test uniquement après l’accord d’Adam. [Administration Firebase Auth](https://firebase.google.com/docs/auth/admin/manage-users)
2. Choisir la région et un nom court, par exemple `nz-todo-mcp` en `europe-west1`. Construire l’origine canonique `https://<service>-<numéro-projet>.<région>.run.app` et vérifier qu’elle correspond au service créé. Cette origine sert à l’audience et aux URL de retour. [URL déterministe Cloud Run](https://cloud.google.com/run/docs/triggering/https-request)
3. Configurer un tenant Auth0 réservé à cet essai. Activer **Resource Parameter Compatibility Profile**. Créer une API RS256 au profil JWT Auth0 standard avec l’identifiant `<origine>/mcp`, des jetons d’au plus une heure et les scopes indiqués. Créer deux applications web confidentielles avec Authorization Code et PKCE. Pour le panneau, autoriser exactement `<origine>/_dev/mcp/callback` et employer `client_secret_post` pour l’échange serveur. Renseigner le retour exact de ChatGPT après création du brouillon. Restreindre l’inscription aux identités de test. Si les refresh tokens sont activés pour ChatGPT, activer la rotation et tester que les nouvelles émissions conservent l’audience et les scopes. Le panneau se reconnecte à expiration. [Compatibilité resource Auth0](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0) · [Profils JWT Auth0](https://support.auth0.com/center/s/article/receive-the-client-id-claim-instead-of-the-azp-claim-in-an-auth0-access-token)
4. Associer l’identifiant exact du compte Auth0 choisi, visible côté administration, à l’UID Firebase de test. Stocker dans Secret Manager `MCP_IDENTITIES_JSON`, par exemple `[{"sub":"<sujet Auth0 exact>","uid":"sandbox-owner","scopes":["sandbox:read","sandbox:write"]}]`, ainsi que `MCP_PANEL_CLIENT_SECRET`. Conserver le secret OAuth du client ChatGPT dans sa configuration de plugin.
5. Après accord, mettre en place avant le premier build un budget mensuel ciblé sur le seul projet de test. Montant proposé de 5 € avec alertes à 50 %, 90 % et 100 %, à adapter à la devise du compte. Vérifier si un plafond Cloud Run peut être ajouté. Il couvre uniquement ce service dans le projet et les opérations en cours peuvent encore générer des frais. L’alerte projet couvre aussi les autres postes. [Budgets Cloud Billing](https://docs.cloud.google.com/billing/docs/how-to/budgets) · [Limites des plafonds Cloud Run](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps)
6. Activer les API Cloud Run, Cloud Build, Artifact Registry et Secret Manager dans le projet de test. Donner à `nz-mcp-runtime` accès uniquement aux deux secrets au niveau de chaque secret. Le rôle d’exécution existant contient `datastore.databases.get`, `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update` et `firebaseauth.users.get`. Vérifier ces droits lors du premier démarrage. Attribuer séparément les droits de déploiement et de build. L’Admin SDK utilise l’identité de service attachée, sans fichier de clé. [Permissions Firestore](https://docs.cloud.google.com/firestore/native/docs/security/iam) · [Déploiement depuis les sources](https://docs.cloud.google.com/run/docs/deploying-source-code)
7. Vérifier la dernière version des règles fermées du Firestore dédié, puis déployer le service. Remplacer les variables et vérifier explicitement l’ID cible avant exécution. Le conteneur refuse au démarrage l’ID Firebase de la PWA.

```sh
(
set -eu
case "$NZ_MCP_PROJECT" in
  nz-todo-mcp-?*) ;;
  *) printf '%s\n' 'Projet Firebase de test invalide' >&2; exit 1 ;;
esac
(cd mcp && firebase deploy --config firebase.json --only firestore:rules --project "$NZ_MCP_PROJECT")

gcloud run deploy nz-todo-mcp --project "$NZ_MCP_PROJECT" --region europe-west1 \
  --source mcp --service-account "$NZ_MCP_SERVICE_ACCOUNT" --allow-unauthenticated \
  --min-instances=0 --max-instances=2 --memory=512Mi --cpu=1 --timeout=30 \
  --set-env-vars "MCP_FIREBASE_PROJECT=$NZ_MCP_PROJECT,MCP_PUBLIC_ORIGIN=$NZ_MCP_ORIGIN,MCP_OAUTH_ISSUER=$NZ_MCP_ISSUER,MCP_OAUTH_CLIENT_ID=$NZ_MCP_CHAT_CLIENT,MCP_PANEL_CLIENT_ID=$NZ_MCP_PANEL_CLIENT,MCP_PANEL_UID=sandbox-owner" \
  --set-secrets "MCP_IDENTITIES_JSON=nz-mcp-identities:1,MCP_PANEL_CLIENT_SECRET=nz-mcp-panel-secret:1"
)
```

L’invocation IAM publique laisse ChatGPT atteindre le middleware OAuth avec son jeton Auth0. Ce middleware protège les données. Vérifier le panneau après connexion, les métadonnées et la réponse `401` avec `WWW-Authenticate` de `/mcp` sans jeton. Vérifier ensuite une petite écriture fictive, sa relecture, son audit et un accès interdit sur un autre UID. Exclure les URL de retour OAuth des journaux de requêtes Cloud Run qui conservent la query string, car elle contient un code bref et un état. Les journaux de l’application ne contiennent ni jetons ni textes d’éléments. Pour revenir en arrière, retirer le plugin ou rétablir la révision Cloud Run précédente.

## 6. Connexion à ChatGPT web

1. Ouvrir un espace **Business ou Enterprise/Edu** éligible sur ChatGPT web et vérifier le droit **Create plugins with MCPs**. Garder la connexion en brouillon ou limitée aux comptes nécessaires pendant l’essai.
2. Ouvrir **Plugins**, cliquer sur **+**, choisir **Add custom MCP server**, nommer le plugin « NZ Todo · Bac à sable » et saisir l’URL HTTPS complète `<origine>/mcp`. Choisir **OAuth** et renseigner l’ID et le secret du client Auth0 dédié à ChatGPT.
3. Dans les réglages du serveur MCP, copier l’URL de retour qui s’affiche et l’ajouter **à l’identique** aux Allowed Callback URLs du client ChatGPT dans Auth0. OpenAI documente différents formats selon le serveur. L’URL affichée dans le workspace fait foi. Finaliser la connexion, installer le plugin et vérifier la liste d’outils.
4. Appeler « Vérifie la connexion au bac à sable NZ Todo ». Vérifier le résultat de `get_connection_status` et la nouvelle date dans le panneau. Demander ensuite de créer un élément fictif « Démo MCP », le relire, le modifier et l’archiver. Valider chaque confirmation affichée par ChatGPT selon l’action demandée, et comparer l’historique avant/après dans le panneau.
5. Si les lectures fonctionnent mais que les écritures renvoient `insufficient_scope`, contrôler à la fois l’autorisation du compte et le scope effectivement émis par Auth0. Reconnecter le plugin après une mise à jour des scopes. Un `401` indique notamment un problème d’audience, de client ou de jeton. Contrôler le profil RFC 8707 et la correspondance exacte de l’URL. Un `403 access_denied` indique notamment un sujet non associé ou un UID désactivé.

Sources à suivre si l’interface change. [Guide ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Authentification et callbacks](https://developers.openai.com/plugins/build/auth)

## 7. Coûts estimés

| Poste | Ordre de grandeur pour la preuve de concept |
| --- | --- |
| Émulateurs | 0 € d’infrastructure. Aucune API OpenAI. |
| Cloud Run et Firestore | Facturation requise pour le déploiement proposé. Avec zéro instance minimale et un exemple de 1 000 requêtes HTTP, 100 mutations et moins de 10 000 lectures par mois, viser environ 0 € pour le calcul et Firestore si les franchises du compte de facturation sont disponibles. Une mutation réussie consomme typiquement deux lectures et deux écritures Firestore. Une consultation de liste lit au plus 51 résultats. Le contrôle de connexion écrit une fois puis lit une fois dans son document d’état. [Tarifs Cloud Run](https://cloud.google.com/run/pricing) · [Tarifs Firestore](https://cloud.google.com/firestore/pricing) |
| Build, images, secrets, logs et réseau | Ces postes peuvent être facturés séparément si leurs franchises sont dépassées. Limiter la rétention des images et des logs et vérifier la facturation. Une alerte de budget ne remplace pas un plafond garanti. |
| Auth0 | Offre Free affichée à 0 $/mois pour le cas B2C. Vérifier la disponibilité des réglages MCP sur le tenant. [Tarifs Auth0](https://auth0.com/pricing) |
| ChatGPT | Aucun coût d’API OpenAI. Si l’espace n’est pas déjà éligible, l’abonnement est le principal coût potentiel. OpenAI affiche le siège standard Business à 25 USD/mois en mensuel ou 20 USD/mois en annuel dans la plupart des pays, avant différences locales et éventuel minimum de sièges. Vérifier le total affiché pour la Belgique avant toute souscription. [Tarifs ChatGPT Business](https://help.openai.com/en/articles/8792828-chatgpt-business-overview) |

## 8. Extension future et points ouverts

- **Écriture autonome sur l’information** — cartographie, statuts, tâches et idées. Futurs scopes par domaine, règles par ressource tenant compte du partage, opérations précises et journalisées. Les décisions personnelles restent à l’utilisateur.
- **Écriture sur demande** — Calendrier, GitHub et documents. Futurs scopes propres à chaque fournisseur et une acceptation vérifiable de l’opération exacte côté serveur. Les confirmations du client ChatGPT s’ajoutent à ce contrôle. Un booléen transmis par le modèle, un titre ou une note ne peut pas servir de preuve.
- **Lecture** — mails, finances, sommeil et temps d’écran. Futurs clients et scopes de lecture uniquement. Aucune route d’écriture, aucun secret fournisseur mis en commun et aucun accès générique.
- **Restant à valider sur le service réel** — configuration précise du workspace ChatGPT et du tenant Auth0, OAuth de bout en bout avec le vrai callback et l’audience RFC 8707, montée de scope et réauthentification, permissions IAM du compte de service, disponibilité sur l’app mobile après publication, coûts et révocation. Les jetons sont des porteurs à durée courte. Une désactivation du UID ou le retrait de son association bloque l’accès côté serveur, même avant l’expiration du jeton.
- **Limites volontaires** — journal borné aux changements les plus récents à l’écran, pas de rétention automatique, de restauration ou de purge, pas de quota par compte, et panneau actualisé à la demande. Les modifications concurrentes exigent une relecture après conflit. Les nouveaux droits ou l’accès aux données réelles demanderaient un audit séparé. La Phase 1 n’inclut aucun tableau de bord général ni intégration bancaire, Apple Health ou Screen Time.
