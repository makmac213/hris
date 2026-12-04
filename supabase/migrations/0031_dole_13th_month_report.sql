-- The DOLE 13th month pay compliance report (compliance review M2; docs/filings.md) asks for the establishment's main
-- line of business and a phone number for the person answering for it. Additive. Safe to run more than once.
alter table employer_registration add column if not exists line_of_business text not null default '';
alter table employer_registration add column if not exists contact_phone text not null default '';
alter table employer_registration drop constraint if exists employer_registration_dole;
alter table employer_registration add constraint employer_registration_dole check (char_length(line_of_business) <= 200 and char_length(contact_phone) <= 40);
