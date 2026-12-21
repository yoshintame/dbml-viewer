# Public DBML fixtures

Well-known sample database schemas converted to DBML. They are inputs for the ER-diagram layout prototype. Two larger schemas used for profiling, Forem and Magento, are not distributed with the repository; see [Forem and Magento](#forem-and-magento-generated-locally). Each file has the schema only: no data, indexes, defaults, checks, notes, views, triggers or procedures. Every file parses with `@dbml/core` 13.1.1 (`new Parser().parse(text, 'dbmlv2')`), and every `Ref` points at an existing table and column.

| File                        | Tables |               Refs | Groups | Source                                                                                                                                                                                                                | License (as found)                                                                                                                                                                                                                                                                                 |
| --------------------------- | -----: | -----------------: | -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sakila.dbml`               |     16 | 22 (21 `>`, 1 `-`) |      4 | MySQL Sakila v1.5: <https://downloads.mysql.com/docs/sakila-db.tar.gz> (linked from <https://dev.mysql.com/doc/index-other.html>), file `sakila-schema.sql`                                                           | New BSD (BSD 3-clause). The license text is in the header of `sakila-schema.sql`, under "Copyright (c) 2006, 2026, Oracle and/or its affiliates".                                                                                                                                                  |
| `chinook.dbml`              |     11 |                 11 |      0 | Chinook v1.4.5: <https://github.com/lerocha/chinook-database>, file `ChinookDatabase/DataSources/Chinook_MySql.sql` (commit `c14389e`)                                                                                | MIT. `LICENSE.md` in the repo has the MIT text, "Copyright (c) 2008-2024 Luis Rocha", and the script header links to it. GitHub's API reports `NOASSERTION` only because the file has an extra title line.                                                                                         |
| `northwind.dbml`            |     13 |                 13 |      3 | Northwind: <https://github.com/microsoft/sql-server-samples>, file `samples/databases/northwind-pubs/instnwnd.sql` (commit `2f85f37`)                                                                                 | MIT. The repo-wide `license.txt` reads "Microsoft SQL Server Sample Code, Copyright (c) Microsoft Corporation, MIT License". The script's own header still says "Copyright Microsoft, Inc. 1994 - 2000, All Rights Reserved" from the SQL Server 2000 era, and the folder has no separate license. |
| `wide-world-importers.dbml` |     32 | 69 (68 `>`, 1 `-`) |      4 | WideWorldImporters OLTP: <https://github.com/microsoft/sql-server-samples>, files `samples/databases/wide-world-importers/wwi-ssdt/wwi-ssdt/{Application,Purchasing,Sales,Warehouse}/Tables/*.sql` (commit `fc28625`) | MIT, from the same repo-wide `license.txt`. The SSDT table files and the WWI README contain no license text of their own.                                                                                                                                                                          |
| `adventure-works.dbml`      |     71 | 90 (84 `>`, 6 `-`) |      5 | AdventureWorks OLTP: <https://github.com/microsoft/sql-server-samples>, file `samples/databases/adventure-works/oltp-install-script/instawdb.sql` (commit `1346b94`)                                                  | MIT, from the same repo-wide `license.txt`. The script header says only "Copyright (C) Microsoft Corporation. All rights reserved." and has no license text of its own.                                                                                                                            |

## Licenses of the fixtures

Each fixture stays under the license of its source. The Apache License 2.0 of this project does not apply to them.

The license texts and upstream copyright notices are in [`LICENSES/`](LICENSES/). The files are copied verbatim from the listed sources; only comment markers and trailing whitespace were removed.

| Fixture                     | License      | License file                                                                                     | Text copied from                                                                                                  |
| --------------------------- | ------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `sakila.dbml`               | BSD 3-clause | [`LICENSES/sakila-BSD-3-Clause.txt`](LICENSES/sakila-BSD-3-Clause.txt)                           | Header of `sakila-schema.sql` in <https://downloads.mysql.com/docs/sakila-db.tar.gz>                              |
| `chinook.dbml`              | MIT          | [`LICENSES/chinook-MIT.txt`](LICENSES/chinook-MIT.txt)                                           | <https://github.com/lerocha/chinook-database/blob/c14389e/LICENSE.md>                                             |
| `northwind.dbml`            | MIT          | [`LICENSES/microsoft-sql-server-samples-MIT.txt`](LICENSES/microsoft-sql-server-samples-MIT.txt) | <https://github.com/microsoft/sql-server-samples/blob/2f85f37/license.txt> (identical at `fc28625` and `1346b94`) |
| `wide-world-importers.dbml` | MIT          | [`LICENSES/microsoft-sql-server-samples-MIT.txt`](LICENSES/microsoft-sql-server-samples-MIT.txt) | <https://github.com/microsoft/sql-server-samples/blob/fc28625/license.txt>                                        |
| `adventure-works.dbml`      | MIT          | [`LICENSES/microsoft-sql-server-samples-MIT.txt`](LICENSES/microsoft-sql-server-samples-MIT.txt) | <https://github.com/microsoft/sql-server-samples/blob/1346b94/license.txt>                                        |

## Common conventions

- One `Ref:` line per foreign key, written as `child.fk > parent.pk`. A `-` (one-to-one) is used only where the FK column is also unique or the primary key.
- Columns are marked `[pk]`, `[not null]` and `[unique]` as in the source. Composite primary keys use an inline `[pk]` on each member column instead of an `Indexes` block. `unique` appears only for single-column unique constraints.
- Column types are copied from the source DDL and lowercased; enum and set literals keep their case. Types that contain spaces or quotes are double-quoted, for example `"smallint unsigned"`.
- Table and column names keep the source spelling: snake_case for Sakila (and the generated Forem and Magento), PascalCase for the others.

## Changes per fixture

### sakila.dbml

- Added four TableGroups by domain:
  - `catalog`: film, film_text, film_actor, actor, film_category, category, language
  - `rental`: rental, payment, inventory, customer
  - `store`: store, staff
  - `geo`: address, city, country
- Added `Enum film_rating` for the inline MySQL `ENUM` on `film.rating`, since DBML enums need a name. `film.special_features` keeps its MySQL `SET(...)` type as a quoted type string.
- `address.location geometry` is included. In the source it sits inside a `/*!50705 ... */` version comment, so it exists on MySQL 5.7.5 and later.
- `store.manager_staff_id` is `UNIQUE` in the source, so its ref is one-to-one (`-`).
- `film_text` has no FK in the source because triggers keep it in sync, so it stays an isolated node.

### chinook.dbml

- Has no TableGroups on purpose, to give the no-group case.
- Includes the self-reference `Employee.ReportsTo > Employee.EmployeeId`.

### northwind.dbml

- Added three TableGroups by domain:
  - `sales`: Orders, Order Details, Customers, CustomerCustomerDemo, CustomerDemographics, Shippers
  - `catalog`: Products, Categories, Suppliers
  - `hr`: Employees, EmployeeTerritories, Territories, Region
- The table name `"Order Details"` contains a space and is kept quoted.
- Includes the self-reference `Employees.ReportsTo`.

### wide-world-importers.dbml

- Removed the schema prefixes. Table names are unique across the four schemas, so plain PascalCase names are used, and there is one TableGroup per original schema: `application` (9), `purchasing` (5), `sales` (9), `warehouse` (9).
- Excluded the `*_Archive` temporal history tables, sequences and views.
- `Application.Logs` is included because it is a regular table in the SSDT project. This makes 32 tables instead of the commonly cited 31. It has no PK and no refs, so it is an isolated node.
- Dropped all 29 audit FKs `LastEditedBy -> People.PersonID`. The `LastEditedBy` columns themselves are kept.
- Kept the other 12 FKs to `People`: ContactPersonID, PrimaryContactPersonID, AlternateContactPersonID, SalespersonPersonID, PickedByPersonID, PackedByPersonID and AccountsPersonID.
- Dropped the temporal period columns `ValidFrom` and `ValidTo` (34 columns in total).
- The source contains no composite FKs, so no "first column only" reduction was needed.
- `StockItemHoldings.StockItemID` is both PK and FK to `StockItems`, so its ref is one-to-one (`-`).
- Computed columns (`AS (...)`) have no declared type in the source. Their types were inferred from the expressions:
  - `People.SearchName`: `nvarchar(101)`, `not null` because it is `PERSISTED NOT NULL`
  - `People.OtherLanguages`, `StockItems.Tags`, `StockItems.SearchDetails`: `nvarchar(max)`
  - `SupplierTransactions.IsFinalized`, `CustomerTransactions.IsFinalized`: `bit`
  - `Invoices.ConfirmedDeliveryTime`: `datetime2(7)`
  - `Invoices.ConfirmedReceivedBy`: `nvarchar(4000)`

### adventure-works.dbml

- Removed the schema prefixes. Table names are unique across the schemas, so plain PascalCase names are used, and there is one TableGroup per original schema: `person` (13), `human_resources` (6), `production` (25), `purchasing` (5), `sales` (19).
- The three `dbo` tables `AWBuildVersion`, `DatabaseLog` and `ErrorLog` are included without a group, so the file mixes grouped and ungrouped tables. They have no refs. `Production.TransactionHistoryArchive` has no refs either, so there are 4 isolated nodes.
- Excluded views, functions, procedures, triggers, full-text catalogs and XML schema collections. Typed `xml(<schema collection>)` columns are plain `xml`.
- No FKs were dropped. There are no audit FKs: AdventureWorks tracks changes with `ModifiedDate` columns only.
- The only composite FK, `SalesOrderDetail(SpecialOfferID, ProductID) -> SpecialOfferProduct(SpecialOfferID, ProductID)`, is reduced to its first column: `SalesOrderDetail.SpecialOfferID > SpecialOfferProduct.SpecialOfferID`.
- The user-defined types are replaced by their base types: `Name` `nvarchar(50)`, `Flag` and `NameStyle` `bit`, `Phone` `nvarchar(25)`, `AccountNumber` `nvarchar(15)`, `OrderNumber` `nvarchar(25)`.
- The source declares almost all uniqueness with `CREATE UNIQUE INDEX` (the `AK_*` indexes), not constraints. Single-column unique indexes are marked `[unique]`, which includes the `rowguid` columns. Multi-column ones are omitted.
- One-to-one refs (`-`), where the FK column is the whole PK: `Person`, `Vendor` and `Store` to `BusinessEntity`, `Employee` and `Password` to `Person`, `SalesPerson` to `Employee`.
- `SalesPersonQuotaHistory` has a PK on `(BusinessEntityID, QuotaDate)`; a commented-out third column in the source is ignored.
- `AWBuildVersion."Database Version"` contains a space and is kept quoted.
- Computed columns (`AS (...)`) have no declared type in the source. Their types were inferred from the expressions and the AdventureWorks documentation:
  - `Customer.AccountNumber`: `varchar(10)`
  - `Document.DocumentLevel`, `Employee.OrganizationLevel`: `smallint`
  - `PurchaseOrderDetail.LineTotal`, `SalesOrderHeader.TotalDue`: `money`
  - `PurchaseOrderHeader.TotalDue`: `money`, `not null` because it is `PERSISTED NOT NULL`
  - `PurchaseOrderDetail.StockedQty`: `decimal(9,2)`
  - `SalesOrderDetail.LineTotal`: `numeric(38,6)`
  - `SalesOrderHeader.SalesOrderNumber`: `nvarchar(25)`
  - `WorkOrder.StockedQty`: `int`
- Converter: `tools/fixtures/adventure-works.ts` (`bun run tools/fixtures/adventure-works.ts instawdb.sql > fixtures/public/adventure-works.dbml`).

## Forem and Magento (generated locally)

`forem.dbml` (136 tables, 143 refs, ungrouped) and `magento.dbml` (255 tables, 328 refs, 26 groups) profile the layout at target sizes. Their sources are under AGPL-3.0 (Forem) and OSL-3.0 (Magento), so they are not distributed with this repository. Generate them locally into the gitignored `fixtures/private/` with the converters in `tools/fixtures/`; `bench` and `profile` find them there by name like any private fixture, and the tests do not need them. The converters read a local copy of the upstream source; they contain no upstream schema data.

Forem (the platform behind dev.to): <https://github.com/forem/forem>, file `db/schema.rb`, commit `c92dfa9` (2026-12-11):

```sh
git clone --filter=blob:none --no-checkout https://github.com/forem/forem /tmp/forem
git -C /tmp/forem sparse-checkout set --no-cone /db/schema.rb
git -C /tmp/forem checkout c92dfa9
mkdir -p fixtures/private
bun run tools/fixtures/rails-schema.ts /tmp/forem/db/schema.rb \
  'Forem (the platform behind dev.to) application database (PostgreSQL, Rails), schema only.' \
  'Source: https://github.com/forem/forem (db/schema.rb, commit c92dfa9)' \
  'Derived from AGPL-3.0 source and remains under AGPL-3.0; the project license does not apply (see README.md).' \
  'Converted to DBML: Rails column types kept; implicit primary keys written out; one Ref per add_foreign_key;' \
  'single-column unique indexes marked [unique]; no TableGroups; indexes, defaults, checks and triggers omitted.' \
  > fixtures/private/forem.dbml
```

Magento Open Source 2.4: <https://github.com/magento/magento2>, files `app/code/Magento/<Module>/etc/db_schema.xml`, branch `2.4-develop`, commit `cac887c` (2026-12-11):

```sh
git clone --filter=blob:none --no-checkout https://github.com/magento/magento2 /tmp/magento2
git -C /tmp/magento2 sparse-checkout set --no-cone '/app/code/Magento/*/etc/db_schema.xml'
git -C /tmp/magento2 checkout cac887c
mkdir -p fixtures/private
bun run tools/fixtures/magento.ts /tmp/magento2 \
  Store,Directory,Eav,Catalog,CatalogInventory,CatalogRule,ConfigurableProduct,Bundle,Downloadable,Swatches,Review,Customer,Quote,Sales,SalesRule,Tax,Weee,OfflineShipping,CheckoutAgreements,GiftMessage,Vault,Wishlist,ProductAlert,Newsletter,Cms,Reports \
  'Magento Open Source 2.4 database (MySQL), schema only: the tables of 26 storefront and commerce modules.' \
  'Source: https://github.com/magento/magento2 (app/code/Magento/<Module>/etc/db_schema.xml, 2.4-develop, commit cac887c)' \
  'Copyright Adobe / Magento, Inc. Derived from OSL-3.0 source and remains under OSL-3.0; the project license does not apply (see README.md).' \
  'Converted to DBML: one TableGroup per module that creates the table; columns and constraints that other' \
  'selected modules add to a table are merged in; indexes, defaults and comments omitted.' \
  > fixtures/private/magento.dbml
```

The header lines after the input arguments become `//` comments at the top of the file. The converters print table and ref counts to stderr: `tables 136, refs 143, one-to-one 6` for Forem and `tables 255, refs 328, one-to-one 5, dropped FKs to unselected modules 0` for Magento. The generated files keep the license of their source.

### forem.dbml (generated)

- Has no TableGroups on purpose: it is the large ungrouped fixture, so the ungrouped tables go through auto-clusters.
- Column types are the Rails types from `schema.rb` (`string`, `text`, `bigint`, `datetime`, `jsonb`, `citext`, `vector(768)` and so on), not the PostgreSQL types. `limit:` and `precision:`/`scale:` become type arguments, and `array: true` columns get a quoted `[]` type, for example `"string[]"`.
- The implicit primary keys are written out: `id bigint [pk]` by default, `id uuid` for `feed_event_receipts`, `username_hash string` for `users_suspended_usernames`. `users_roles` is `id: false` and has no PK.
- One `Ref` per `add_foreign_key` (143). When the call has no `column:`, the column is the Rails default, the singularized parent table name plus `_id` (122 refs), and the converter fails if that column does not exist.
- No FKs were dropped. `users` has an in-degree of 74, almost all of them `user_id` ownership columns and only one creator column (`user_queries.created_by_id`), so it is a real domain hub, not audit noise.
- 39 tables have no FK at all (settings tables, Blazer and Flipper engine tables, polymorphic `follows`, `context_notifications` and others), so they are isolated nodes. Polymorphic associations are not declared FKs and are not derived.
- Rails has no unique constraints, so single-column `unique: true` indexes are marked `[unique]`. Partial unique indexes (`where:`) and multi-column ones are omitted.
- One-to-one refs (`-`), where the FK column has a unique index: `profiles`, `users_settings`, `users_notification_settings` and `onboarding_checklists` to `users`, `article_activities` and `discussion_locks` to `articles`.
- The source contains no composite FKs and no self-references.
- Converter: `tools/fixtures/rails-schema.ts` (`bun run tools/fixtures/rails-schema.ts schema.rb <header lines...> > fixtures/private/forem.dbml`, full command above). It also converts Mastodon `db/schema.rb` v5.0.1 (123 tables, 165 refs), which was not used because it is below 130 tables.

### magento.dbml (generated)

- A subset of 26 of the 66 modules that create tables (255 of 333 tables): the storefront catalog, customer, checkout, order and promotion modules plus content and reports. One TableGroup per module that creates the table: `store` (3), `directory` (5), `eav` (20), `catalog` (63), `catalog_inventory` (6), `catalog_rule` (9), `configurable_product` (3), `bundle` (12), `downloadable` (9), `swatches` (1), `review` (13), `customer` (19), `quote` (8), `sales` (37), `sales_rule` (11), `tax` (7), `weee` (1), `offline_shipping` (1), `checkout_agreements` (2), `gift_message` (1), `vault` (2), `wishlist` (3), `product_alert` (2), `newsletter` (6), `cms` (4), `reports` (7).
- Left out: admin and infrastructure modules (`User`, `Authorization`, `Integration`, `Security`, `Indexer`, `Cron`, the message queue and async-operation modules, `MediaGallery`, `NewRelicReporting` and others), `Paypal`, URL rewrites, search, sitemap, themes and widgets. No selected table has an FK to a table of a left-out module, so no FKs were dropped for the subset.
- A table is owned by the module whose `<table>` declaration has `engine=`. Columns and constraints that other selected modules add to it are merged in: `GiftMessage`, `OfflineShipping` and `Weee` add columns to the quote and sales tables, `Swatches` to `catalog_eav_attribute`. The columns that left-out modules add are omitted: 4 from `Paypal`, 1 from `Persistent`, 1 from `CatalogSearch`.
- Column types follow `xsi:type`; integer types keep `unsigned` as a quoted type, for example `"int unsigned"`. `varchar` without a `length` is `varchar(255)`, the declarative-schema default.
- `product_alert_price` declares its `store_id` FK with `table="product_alert_stock"`, a copy-paste slip in the source. The ref is attached to the table that declares the constraint, `product_alert_price`.
- Magento FKs are single-column, so there is no composite reduction.
- `store` has an in-degree of 79 from `store_id` columns. These are real scope FKs and are kept.
- 55 tables have no FK: mostly indexer tables (`*_idx`, `*_tmp`, `*_replica`, `catalog_product_index_*`) and the sales grid tables. They are isolated nodes.
- Self-references: `quote_item.parent_item_id`, `quote_address_item.parent_item_id` and `sales_payment_transaction.parent_id`.
- Converter: `tools/fixtures/magento.ts` (`bun run tools/fixtures/magento.ts <magento2 checkout> <comma-separated modules> <header lines...> > fixtures/private/magento.dbml`, modules in the TableGroup order above; full command above).
