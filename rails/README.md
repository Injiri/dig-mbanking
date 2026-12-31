# Mobile-money rails

These TypeScript modules are independent of the legacy Laravel application.
From this directory, install dependencies and run the checks with:

```sh
npm install
npx tsc --noEmit
npm test
```

The production stack is defined in the repository-root
`docker-compose.prod.yml`. Set `APP_KEY`, `DOMAIN`, `ACME_EMAIL`, `POSTGRES_DB`,
`POSTGRES_USER`, `POSTGRES_PASSWORD`, and `REDIS_PASSWORD` in the deployment
environment before starting it. Run `php artisan migrate --force` in the app
container as a controlled deployment step.

## M-Pesa Daraja

`DarajaClient` supports `mock`, `sandbox`, and `production` modes. Mock mode is
the default when using `darajaConfigFromEnvironment` and never sends a network
request. Live modes read credentials from `MPESA_CONSUMER_KEY`,
`MPESA_CONSUMER_SECRET`, `MPESA_SHORT_CODE`, `MPESA_PASSKEY`,
`MPESA_CALLBACK_URL`, `MPESA_INITIATOR_NAME`, and
`MPESA_SECURITY_CREDENTIAL`. Keep these values in the deployment secret store;
do not commit them.

Callback parsing validates successful STK metadata and C2B transaction details.
`InMemoryCallbackIdempotencyStore` is intended for tests and single-process
development only. Production integrations must supply a durable store whose
`processOnce` operation is atomic across workers and restarts. A parsed callback
is not proof of payment by itself: before a handler credits funds, reconcile the
callback with the initiated request and trusted Daraja transaction details.

## USSD

`handleUssdRequest` is a pure menu adapter for Africa's Talking `sessionId`,
`phoneNumber`, and accumulated `text` fields. Inject a `UssdBankingService`
implementation that performs PIN verification with rate limiting and lockout,
atomic balance/transfer operations, statement reads, and deposit prompts. The
engine does not persist balances, PINs, or provider state.
