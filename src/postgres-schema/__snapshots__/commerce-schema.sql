CREATE TABLE "public"."customers" (
  "id" UUID NOT NULL,
  "email" TEXT,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customers_email_key" UNIQUE ("email")
);

CREATE TABLE "sales"."orders" (
  "id" BIGINT NOT NULL,
  "customer_id" UUID NOT NULL
);

ALTER TABLE "sales"."orders"
  ADD CONSTRAINT "orders_customer_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers" ("id");

CREATE INDEX "orders_customer_idx"
  ON "sales"."orders" ("customer_id");
