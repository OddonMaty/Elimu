# Elimu · Base de données et sécurité

## Environnements

| Environnement | Projet Supabase | Variables Vercel |
|---|---|---|
| Production | projet de production | environnement **Production** |
| Développement / préproduction | `elimu-dev` (`ouzwzsklgnqhyjcwaskn`) | environnement **Preview** (branches) |

Ne jamais mélanger les clés des deux projets. Les comptes de démonstration de `elimu-dev` sont décrits dans `seed_dev.sql` (mot de passe commun `ElimuDev#2026`). **Ne jamais exécuter `seed_dev.sql` en production.**

## Migrations

`01` à `11` : migrations d'origine. `12` à `14` : durcissement de la sécurité. `15` et `16` : paiements déclarés par les parents, descriptions des plans. `17` et `18` : notifications. `19` : suivi de candidature. `20` : matières, affectation des enseignants et saisie réelle des notes.

| Fichier | Contenu |
|---|---|
| `12_security_rls_p0.sql` | Remplace **toutes** les politiques RLS : accès par rôle (direction, proviseur, secretariat, teacher, tresorerie, parent), isolation entre écoles, triggers anti-élévation de privilèges, fonctions durcies (`search_path`, droits), stockage |
| `13_application_payment_and_triggers.sql` | Déclaration de paiement des frais de dossier par le candidat, justification d'absence par le parent, matricule et code d'invitation générés par le serveur |
| `14_integrity_indexes.sql` | Index, unicités (matricule, facture, présence du jour, bulletin, classe), `updated_at`, effectif des classes automatique |

Ordre d'application en production : 12, 13, 14, **en même temps que le déploiement du code de cette branche** (le code ancien casserait : dépôt de dossier, paiement des frais, présences, bulletins).

## Ce que garantit le nouveau modèle de sécurité (testé sur `elimu-dev`)

- Un visiteur anonyme ne lit ni ne modifie aucune table ; il dépose un dossier, suit son dossier par identifiant (`get_application_status`) et déclare son paiement (`declare_application_payment`).
- Un parent ne voit que ses enfants (élève, notes, bulletins, factures, devoirs de la classe) et ses propres messages ; il ne peut ni changer son rôle, ni l'école, ni les factures ; il peut justifier l'absence de son enfant.
- Un enseignant voit élèves, présences, notes ; saisit présences, devoirs et notes ; ne voit ni factures, ni dossiers d'admission, ni invitations.
- Le secrétariat gère élèves, dossiers et factures ; la trésorerie gère factures et barème ; le proviseur gère classes et emplois du temps ; la direction gère tout dans son école.
- Aucun utilisateur ne voit ni ne modifie les données d'une autre école.

## Points connus, à traiter ensuite

- `schools` reste lisible en entier par le public (e-mail, téléphone, numéro de paiement) : prévoir une vue limitée à la vitrine.
- Les pièces d'admission ne sont pas isolées par école au niveau du stockage (le personnel d'une autre école pourrait les lire) : chemins `<école>/...` à prévoir.
- `medical_notes` est lisible par tout le personnel de l'école.
- Le compte `superadmin` n'a pas d'école : il ne voit que les données publiques tant qu'une politique dédiée n'existe pas.
- Le suivi des devoirs rendus (`homeworks.submission_status`) est partagé par tous les élèves de la classe : il faut une table `homework_submissions`.
- Paiement des factures côté parent et justification d'absence côté parent : écrans simulés (aucune écriture, aucun paiement réel). À brancher sur de vraies actions.
- En cas d'erreur Supabase, `src/services/api.ts` bascule en silence sur des données de démonstration : à retirer pour ne pas masquer les refus d'accès.
- Réglage Supabase Auth : la confirmation d'e-mail est déconseillée dans `BACKEND_SETUP.md` ; à activer avant l'ouverture au public.

## Notifications (migration 17, fonction `process-outbox`)

Les événements métier écrivent dans `notifications_outbox` (par triggers et fonctions serveur) :
dossier reçu, frais de dossier déclarés, paiement de facture déclaré (alertes à la direction et au secrétariat) ;
candidature refusée, parent invité avec son code d'activation, enfant rattaché (messages aux parents).
Le parent donne son consentement dans le formulaire (`notify_email`, `notify_whatsapp`).

La fonction Edge `process-outbox` envoie les messages en attente. **Elle n'envoie rien tant que ces étapes ne sont pas faites :**

1. Définir les secrets de la fonction (Supabase → Edge Functions → Secrets) : `RESEND_API_KEY`, `EMAIL_FROM` (adresse d'un domaine vérifié chez Resend), `APP_URL` (adresse publique de l'application, sans « / » final).
2. Planifier l'appel toutes les minutes (pg_cron + pg_net) avec la clé `service_role` stockée dans le Vault.
3. WhatsApp et SMS : les messages sont marqués `skipped` (non perdus) tant qu'aucun prestataire n'est branché.

Consulter la file : `select event_type, channel, status, last_error, created_at from notifications_outbox order by created_at desc;`

## Matières, notes et bulletins (migration 20)

- `subjects` : matières de l'école. `class_subjects` : matière d'une classe, avec le **maximum d'une période**, le **maximum d'un examen** et l'**enseignant affecté**.
- Le bulletin suit la structure RDC : 6 évaluations par matière (`p1`, `p2`, `ex1` pour le semestre 1 ; `p3`, `p4`, `ex2` pour le semestre 2).
- **Toute note passe par la fonction `save_grades`** : elle vérifie que l'enseignant est affecté à la matière (la direction, le préfet et le secrétariat peuvent saisir pour toutes), contrôle les maxima, crée le bulletin annuel de l'élève si besoin, puis recalcule totaux par semestre, pourcentages et rangs de la classe. Un élève ne peut pas être noté hors de sa classe.
- Le pourcentage reflète l'avancement de l'année : il est calculé sur les seules évaluations déjà saisies.
- L'année du bulletin est `schools.current_academic_year` : elle doit être renseignée dans les paramètres de l'école avant la première saisie.
- Les bulletins créés par ce circuit portent `term = 'Année'` ; le classement ne porte que sur eux.
