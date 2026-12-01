-- Audit technique du 01/12 :
--  · mot de passe oublié : lien de réinitialisation envoyé par mail (seule son empreinte SHA-256 est gardée) ;
--  · notifications de l'espace : date de dernière lecture (pastille avec le nombre) et suppression par compte ;
--  · spectacles proposés par un partenaire : le lieu garde son auteur et attend la validation d'un agent.
-- mysql -u root webar < database/migrations/2026-12-01_comptes_notifications_propositions.sql
ALTER TABLE compte
  ADD COLUMN jeton_reinit_hash     CHAR(64) NULL DEFAULT NULL COMMENT 'Empreinte SHA-256 du lien « mot de passe oublié »' AFTER derniere_connexion,
  ADD COLUMN jeton_reinit_expire   DATETIME NULL DEFAULT NULL COMMENT 'Fin de validité du lien (1 h)' AFTER jeton_reinit_hash,
  ADD COLUMN notifications_lues_le DATETIME NULL DEFAULT NULL COMMENT 'Dernière ouverture des notifications' AFTER jeton_reinit_expire;

CREATE TABLE notification_masquee (
  compte_id   INT UNSIGNED NOT NULL,
  journal_id  BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (compte_id, journal_id),
  KEY fk_notif_journal (journal_id),
  CONSTRAINT fk_notif_compte FOREIGN KEY (compte_id) REFERENCES compte (id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_journal FOREIGN KEY (journal_id) REFERENCES journal (id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='Notifications supprimées par un compte (le journal, lui, est conservé)';

ALTER TABLE lieu
  ADD COLUMN proprietaire_id  INT UNSIGNED NULL DEFAULT NULL COMMENT 'Partenaire qui a proposé le spectacle (vide : la Ville)' AFTER id,
  ADD COLUMN validation       ENUM('VALIDE','BROUILLON','PROPOSE','REFUSE') NOT NULL DEFAULT 'VALIDE' COMMENT 'Spectacle proposé par un partenaire : validé par un agent' AFTER actif,
  ADD COLUMN motif_validation VARCHAR(500) NULL DEFAULT NULL COMMENT 'Motif du refus de la proposition' AFTER validation,
  ADD KEY fk_lieu_proprietaire (proprietaire_id),
  ADD CONSTRAINT fk_lieu_proprietaire FOREIGN KEY (proprietaire_id) REFERENCES compte (id) ON DELETE SET NULL;
