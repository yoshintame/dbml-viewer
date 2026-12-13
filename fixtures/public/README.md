# Public DBML fixtures

Well-known sample database schemas converted to DBML. They are inputs for the ER-diagram layout prototype. Each file has the schema only: no data, indexes, defaults, checks, notes, views, triggers or procedures. Every file parses with `@dbml/core` 13.1.1 (`new Parser().parse(text, 'dbmlv2')`), and every `Ref` points at an existing table and column.

| File | Tables | Refs | Groups | Source | License (as found) |
| --- | ---: | ---: | ---: | --- | --- |
| `sakila.dbml` | 16 | 22 (21 `>`, 1 `-`) | 4 | MySQL Sakila v1.5: <https://downloads.mysql.com/docs/sakila-db.tar.gz> (linked from <https://dev.mysql.com/doc/index-other.html>), file `sakila-schema.sql` | New BSD (BSD 3-clause). The license text is in the header of `sakila-schema.sql`, under "Copyright (c) 2006, 2026, Oracle and/or its affiliates". |
| `chinook.dbml` | 11 | 11 | 0 | Chinook v1.4.5: <https://github.com/lerocha/chinook-database>, file `ChinookDatabase/DataSources/Chinook_MySql.sql` (commit `c14389e`) | MIT. `LICENSE.md` in the repo has the MIT text, "Copyright (c) 2008-2024 Luis Rocha", and the script header links to it. GitHub's API reports `NOASSERTION` only because the file has an extra title line. |
| `northwind.dbml` | 13 | 13 | 3 | Northwind: <https://github.com/microsoft/sql-server-samples>, file `samples/databases/northwind-pubs/instnwnd.sql` (commit `2f85f37`) | MIT. The repo-wide `license.txt` reads "Microsoft SQL Server Sample Code, Copyright (c) Microsoft Corporation, MIT License". The script's own header still says "Copyright Microsoft, Inc. 1994 - 2000, All Rights Reserved" from the SQL Server 2000 era, and the folder has no separate license. |
| `wide-world-importers.dbml` | 32 | 69 (68 `>`, 1 `-`) | 4 | WideWorldImporters OLTP: <https://github.com/microsoft/sql-server-samples>, files `samples/databases/wide-world-importers/wwi-ssdt/wwi-ssdt/{Application,Purchasing,Sales,Warehouse}/Tables/*.sql` (commit `fc28625`) | MIT, from the same repo-wide `license.txt`. The SSDT table files and the WWI README contain no license text of their own. |

## Common conventions

- One `Ref:` line per foreign key, written as `child.fk > parent.pk`. A `-` (one-to-one) is used only where the FK column is also unique or the primary key.
- Columns are marked `[pk]`, `[not null]` and `[unique]` as in the source. Composite primary keys use an inline `[pk]` on each member column instead of an `Indexes` block. `unique` appears only for single-column unique constraints.
- Column types are copied from the source DDL and lowercased; enum and set literals keep their case. Types that contain spaces or quotes are double-quoted, for example `"smallint unsigned"`.
- Table and column names keep the source spelling: snake_case for Sakila, PascalCase for the others.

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
