# Analyse du workflow NOTAM SOFIA

Observation réalisée le 2026-10-04 sur le site officiel SOFIA-Briefing, en navigateur, sans compte, sans dépôt de plan de vol et sans modification de LoloNavLog. Les résultats NOTAM sont éphémères : les exemples décrivent la structure observée, pas une information de vol à conserver.

## Conclusion

Le parcours public complet a été reproduit dans une session Chrome neuve et anonyme pour le trajet VFR LFNG → LFMV, avec le point tournant 4345N00430E et le dégagement/survolé LFTW :

1. Préparer le vol, choisir Navigation.
2. Saisir puis sélectionner LFNG et LFMV dans les suggestions.
3. Ajouter le point tournant et l'aérodrome.
4. Suivre Trajet.
5. Vérifier les paramètres et choisir Rechercher.
6. Obtenir notamroute.html, intitulée PIB Trajet.

SOFIA est consultable anonymement pour ce parcours. La session publique crée toutefois un JSESSIONID HttpOnly, et le passage entre écrans repose sur JavaScript, un état de session serveur et des requêtes internes non documentées. Il ne faut ni réutiliser une valeur de cookie, ni faire de LoloNavLog un client HTTP de ces mécanismes internes.

Si une fonctionnalité future est explicitement autorisée, l'option à retenir est une automatisation de navigateur visible et limitée au parcours normal : préremplissage, sélection des suggestions et validation du résultat avec l'utilisateur présent. Une intégration HTTP directe demanderait de reproduire des détails internes non contractuels et serait fragile. Cette conclusion ne constitue ni une implémentation ni une autorisation d'en lancer une.

## Périmètre et méthode

- Pages observées : prepavol.html, notamform.html et notamroute.html du domaine officiel.
- Session Chrome temporaire et profil neuf ; aucun identifiant, mot de passe, plan de vol ou donnée LoloNavLog n'a été envoyé.
- Les valeurs de cookies n'ont jamais été enregistrées. Seuls le nom, le domaine, le chemin et les attributs de sécurité ont été relevés.
- Les scripts publics chargés ont été lus pour confirmer les contrôles et l'ordre des actions, sans appeler d'endpoint non proposé par l'interface.
- Une recherche a été exécutée via les liens et contrôles de la page. L'heure, les NOTAM et le contenu du PIB changent avec le temps.

Les références institutionnelles décrivent SOFIA comme le point de consultation des NOTAM et présentent le briefing comme un service public ; l'accès au dépôt de FPL est, lui, le flux qui nécessite un compte. Voir [la page d'accueil SOFIA](https://sofia-briefing.aviation-civile.gouv.fr/sofia/pages/homepage.html), la [FAQ SIA](https://www.sia.aviation-civile.gouv.fr/faqs) et l'[AIC SOFIA-Briefing](https://www.sia.aviation-civile.gouv.fr/documents/download/f/d/10158914/).

## État pertinent de LoloNavLog

| Élément SOFIA | Donnée LoloNavLog disponible | Limite d'une future tâche |
| --- | --- | --- |
| Départ et destination | premier et dernier waypoint de effectiveRouteOrder | le nom saisi n'est pas toujours un code OACI |
| Points tournants | waypoints effectifs intermédiaires, nom et parfois latitude/longitude calculées | SOFIA attend son propre format |
| Niveau/plancher/plafond | altitude et référence possibles par waypoint | aucune traduction métier vers SOFIA n'existe |
| Date et heure | absentes du modèle route | doivent être demandées à l'utilisateur |
| Dégagements/survolés | absents du modèle | doivent être saisis par l'utilisateur |
| Type VFR/IFR et largeur | absents du modèle | doivent être choisis par l'utilisateur |

Il n'existe actuellement ni fournisseur NOTAM, ni filtre NOTAM, ni stockage de PIB dans LoloNavLog. La date, les alternates et les paramètres de briefing ne font pas partie du fichier route persistant. Aucun changement à ce modèle, au serveur, à la sidebar ou à app.js n'est proposé ici.

## Étape 1 : Préparer le vol

URL : https://sofia-briefing.aviation-civile.gouv.fr/sofia/pages/prepavol.html

Le mode Navigation est le radio <code>#id_flightnav</code>, valeur N. Le mode local est <code>#id_flightlocal</code>, valeur L. Il faut déclencher le vrai clic ou l'événement normal du contrôle : les sections et validations sont pilotées par JavaScript.

| Rôle | Sélecteur observé | Comportement constaté |
| --- | --- | --- |
| Mode navigation | <code>#id_flightnav</code> | affiche les éléments du trajet |
| Date de départ | <code>#id_departureDate_val</code> | champ en lecture seule, widget calendrier <code>#cal_btn</code> |
| Heure de départ | <code>#id_departureTime_val</code> | champ en lecture seule, widget horaire <code>#time_btn</code> |
| Départ | <code>#id_aerodep_val</code> | texte en majuscules, autocomplétion |
| Destination | <code>#id_aerodest_val</code> | texte en majuscules, autocomplétion |
| Ajouter un point | <code>#id_button_add_waypoint</code> | appelle addWaypoint() |
| Ajouter un aérodrome | <code>#id_button_add_aerodrome</code> | appelle addAeroNav(false) |
| Aller à Trajet | lien <code>a.ajax-link</code>, texte Trajet | lien vers notamform.html géré par script |

Les champs OACI affichent une liste <code>.autocomplete-suggestions</code> d'éléments <code>.autocomplete-suggestion</code>. Après saisie puis sélection, SOFIA a résolu LFNG MONTPELLIER CANDILLARGUES et LFMV AVIGNON CAUMONT. Une future automatisation doit sélectionner la suggestion proposée et vérifier l'état de validation ; écrire seulement la valeur ne suffit pas.

La date et l'heure ne doivent pas être affectées directement : elles sont en lecture seule et dépendent des widgets. La recherche de test utilisait les valeurs proposées par SOFIA dans la session courante ; elle ne valide donc pas un algorithme local de calcul d'heure de départ.

### Points tournants

Le bouton ajoute dans <code>#wayPoints_list</code> une ligne <code>div.input-group.mb-2</code> avec un champ <code>input.form-control.maj</code> sans identifiant ni nom stable. Le ciblage observé est :

    #wayPoints_list > div.input-group > input

L'ordre DOM est l'ordre transmis par le contrôle JavaScript ; une future automatisation doit préserver l'ordre effectif LoloNavLog. Le script public collecte les champs dans cet ordre et expose suppWaypoint() pour la suppression. Aucun maximum explicite n'a été constaté ; cela ne prouve pas l'absence de limite serveur.

L'aide SOFIA accepte un point significatif de cinq lettres, une radioaide, une coordonnée de 11 caractères telle que 4536N00123W, ou un aérodrome/héliport français. Le test 4345N00430E est resté accepté. Cela ne prouve pas qu'une coordonnée LoloNavLog arbitraire est exploitable sans conversion et validation de format.

### Dégagements et aérodromes survolés

Le premier champ créé a été observé comme <code>#id_aeronav1</code>, avec validation positive après sélection de LFTW NIMES GARONS. SOFIA nomme une seule liste « Aérodromes de dégagement ou survolés » ; l'interface ne distingue pas deux sémantiques séparées. Une future UI doit laisser le pilote choisir ce qui est envoyé dans cette liste.

## Étape 2 : formulaire de recherche

URL : https://sofia-briefing.aviation-civile.gouv.fr/sofia/pages/notamform.html

Le lien Trajet est traité par le gestionnaire <code>.ajax-link</code>. Dans le parcours normal, il reconstruit l'écran avec les valeurs route présentes dans la session. Ouvrir directement cette URL est insuffisant pour reconstituer un trajet : l'essai direct n'avait pas le contexte de route.

| Rôle | Sélecteur | Valeur affichée |
| --- | --- | --- |
| Durée | <code>#notam_durationTime_route_value</code> | 1200 |
| Niveau inférieur | <code>#id_flight_level_lower_val</code> | 0 |
| Niveau supérieur | <code>#id_flight_level_upper_val</code> | 999 |
| Rayon navigation | <code>#id_cylinder_radius_valN</code> | 30 |
| Rayon local | <code>#id_cylinder_radius_valL</code> | 25 |
| Demi-couloir | <code>#id_notam_couloir_val</code> | 15 |
| VFR | <code>#id_notam_vfr</code>, valeur V | coché |
| IFR | <code>#id_notam_ifr</code>, valeur I | coché |
| Lancer | <code>a.ajax-link[href$="notamroute.html"]</code> | texte Rechercher |

L'aide officielle indique une durée HHMM entre 0001 et 9600, un plancher et plafond FL de 1 à 3 chiffres, des contraintes de rayon et demi-couloir, et au moins une règle VFR/IFR. Les deux règles étaient cochées par défaut et le PIB les rendait sous la forme IV.

La signification opérationnelle de 0, 999, du rayon 30 et du demi-couloir 15 ne doit pas être réinterprétée par LoloNavLog. L'écran résultat a présenté une durée 1159 alors que le champ initial affichait 1200, ce qui montre qu'une valeur peut être normalisée ou liée à l'heure courante côté SOFIA. Une future intégration doit afficher les paramètres retournés et ne jamais les recalculer localement.

## Étape 3 : résultat PIB Trajet

La recherche a ouvert https://sofia-briefing.aviation-civile.gouv.fr/sofia/pages/notamroute.html. Le test a produit <code>#id_title_route</code> = PIB Trajet.

| Information récapitulative | Sélecteur |
| --- | --- |
| date de production | <code>#id_proddate_notam</code> |
| début | <code>#id_startdate_notam</code> |
| durée | <code>#id_timeduration_notam</code> |
| règles de vol | <code>#id_flightrules_notam</code> |
| départ / arrivée | <code>#id_airdep_notam</code>, <code>#id_airdes_notam</code> |
| plancher / plafond | <code>#id_plancher_notam</code>, <code>#id_plafond_notam</code> |
| rayon / demi-couloir | <code>#id_rayon_notam</code>, <code>#id_demicouloir_notam</code> |
| dégagements / points | <code>#id_degagt_notam</code>, <code>#id_waypoints_notam</code> |

Le contenu est regroupé en sections départ, arrivée, « Aérodromes de dégagement ou survolés », puis EN-ROUTE, avec sous-catégories opérationnelles. Un groupe vide affiche NIL.

Chaque NOTAM sélectionnable est précédé d'une case <code>input[type="checkbox"]</code> dont l'identifiant commence par <code>id_notam_checkbox_</code> ; le parent immédiat observé est <code>.form-check</code>. L'identifiant contient un numéro de résultat et des libellés dynamiques : il ne doit pas être figé. Le sélecteur robuste est :

    input[id^="id_notam_checkbox_"]

<code>#id_notam_select_all_checkbox</code> agit sur la sélection globale. Les cases étaient cochées par défaut lors de cette recherche.

### Texte brut et texte décodé

Le DOM affiche les champs NOTAM normalisés mais non réécrits : numéro, DU/AU, A), Q), E) et, lorsque présents, D), F), G). Les fragments sont rendus en <code>small.notam-text</code>. Aucune version métier « décodée » distincte n'a été observée. Les catégories SOFIA organisent le texte, elles ne remplacent pas le texte officiel.

Un futur affichage devrait conserver le texte officiel tel que retourné. Toute aide de lecture devrait être étiquetée comme telle ; il ne faut pas déduire la criticité, l'altitude applicable ou l'activation à partir d'un champ isolé.

### Impression

Le bouton public est <code>#id_notamroute_print_button</code>, texte Imprimer. <code>#id_notamroute_flightrecord_button</code> ajoute au dossier de vol. Aucun des deux n'a été activé : l'analyse ne devait ni enregistrer de dossier ni ouvrir une impression native. Une future fonctionnalité devrait confier l'impression à la page SOFIA, après sélection des NOTAM par le pilote.

## Réseau, session et état

| Action | Requête observée | Initiateur |
| --- | --- | --- |
| ouvrir Préparer le vol | GET /sofia/pages/prepavol.html | navigateur |
| ouvrir Trajet | GET /sofia/pages/notamform.html | script interface |
| Rechercher | GET /sofia/pages/notamroute.html | script interface |

Les ressources chargées incluent prepa_form.js, prepa_field_control.js, sessionManager.js, prepa_others_function.js, le widget d'autocomplétion et les widgets date/heure. Les scripts publics montrent jQuery AJAX, les variables de page sessionRouteValues, sessionNotamValues et waypoints_array, et notamment sethiddenvaluesNotamRoute, verifDataNotamRouteprep, checkWaypointsFormat, addWaypoint et addAeroNav.

La session fraîche a créé un seul cookie observé : JSESSIONID, domaine sofia-briefing.aviation-civile.gouv.fr, chemin /, HttpOnly. Sa valeur est exclue de toute sortie. localStorage et sessionStorage étaient vides. L'état entre écrans doit être traité comme une combinaison d'état JavaScript transitoire et de session serveur, pas comme un contrat de stockage Web.

Aucune requête réseau d'autocomplétion distincte n'a été observée. Cela ne prouve pas que la liste soit locale ni stable : les suggestions restent un comportement d'interface, non une API.

## Faisabilité d'une automatisation future

### A : navigateur, recommandée sous réserve d'autorisation

1. Démarrer une session neuve, sans réutiliser de cookie.
2. Naviguer vers la page officielle.
3. Préremplir seulement les éléments confirmés par l'utilisateur.
4. Sélectionner chaque suggestion SOFIA et vérifier sa validation.
5. Utiliser les widgets date/heure.
6. Cliquer les liens normaux et attendre le changement de page.
7. Vérifier le récapitulatif du PIB avant toute lecture.
8. Laisser l'utilisateur sélectionner les NOTAM et imprimer dans SOFIA.

Cette assistance reste sensible aux changements visuels, aux délais, à l'accessibilité et aux conditions d'utilisation du site. Elle doit aider à la préparation et ne peut pas devenir une source autonome de décision aéronautique.

### B : HTTP direct, non recommandé

Les contrôles n'ont pas de name HTML stable pour une soumission native, les pages sont pilotées par JavaScript, et un JSESSIONID est créé. Reproduire ce comportement demanderait de dépendre d'implémentations internes non documentées. L'analyse n'a découvert aucune API officielle de recherche NOTAM à appeler depuis LoloNavLog. Aucun endpoint interne n'a été testé directement.

### C : saisie manuelle, repli nécessaire

La consultation directe du site doit rester possible : code OACI absent, date/heure, niveau, largeur de couloir, règles et dégagements exigent une décision opérationnelle de l'utilisateur.

## Vérifications à faire avant toute implémentation

- Confirmer avec SIA/DGAC qu'une automatisation de navigateur est permise pour l'usage envisagé.
- Définir l'expérience des waypoints sans code SOFIA valide et des coordonnées.
- Obtenir les choix explicites de date UTC, heure, VFR/IFR, plancher/plafond, couloir et alternates.
- Définir une politique de non-stockage du PIB, de son contenu et des identifiants de session.
- Refaire le test sur navigateur visible avec plusieurs points/dégagements, puis vérifier manuellement le PIB.
- Tester l'impression seulement dans une tâche autorisée, sans créer de dossier de vol ni soumettre de FPL.

## Réponses directes

- **Workflow public reproductible anonymement ?** Oui, y compris le PIB LFNG → LFMV dans une session neuve.
- **Contrôles déterminants ?** Le radio Navigation, les champs OACI avec sélection de suggestion, les widgets date/heure, les listes dynamiques, puis les liens Trajet et Rechercher.
- **Quelle session ?** Un JSESSIONID HttpOnly de session serveur, sans stockage Web observé ; aucune valeur n'est conservée.
- **Le résultat est-il filtré ?** Oui, il est construit avec départ, arrivée, point, dégagement, règles, niveaux, rayon et couloir et regroupé par zones/catégories. Le détail du filtrage est côté SOFIA et ne doit pas être reproduit localement.
- **Le DOM fournit-il un texte décodé ?** Non, il rend le texte officiel structuré par rubriques, avec les lignes A), Q), E) et apparentées.
- **Quelle stratégie ?** Une assistance par navigateur, visible et validée par le pilote, seulement si une future tâche l'autorise. Ne pas appeler les mécanismes HTTP internes.
