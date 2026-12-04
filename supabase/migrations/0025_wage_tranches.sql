-- Minimum wage by category (docs/minimum-wage.md). A wage order sets different rates by establishment size, sector
-- or locality, so each branch records which category applies. Null means the region's highest rate, which is what
-- payroll used before this column existed. The rates and their start dates live in lib/regions.ts.
-- Additive only: one nullable column.

alter table locations add column if not exists wage_category text;
alter table locations drop constraint if exists locations_wage_category_needs_region;
alter table locations add constraint locations_wage_category_needs_region
  check (wage_category is null or (ph_region is not null and length(wage_category) between 1 and 40));
