# Azure Federated Auth

Three workload identity federation tasks and two helpers. Each federation task turns an OIDC token
issued for an AzureRM service connection into credentials for a different consumer, without any
stored secret. Each requests its own OIDC token, so they are independent and can be combined in one
job - for example to authenticate Terraform's `azurerm` provider and backend and its `google`
provider at once.

The federation tasks require `System.AccessToken` to be available to the job.

## AzureFederatedAuth@2

Publishes the OIDC token as the assertion Terraform's `azurerm` provider exchanges on its own.

- inputs: `serviceConnection`, `printTokenHashes`
- sets: `ARM_OIDC_TOKEN` (secret), `ARM_TENANT_ID`, `ARM_CLIENT_ID`

`AzureFederatedAuth@1` is the Azure-only predecessor. It is frozen, as is `GoogleFederatedAuth@1`.

## AzureScopedAccessToken@1

Exchanges the OIDC token for a Microsoft Entra access token for the requested resource, for
consumers such as `git` that cannot perform the exchange themselves.

- inputs: `serviceConnection`, `scope`, `accessTokenVariable`, `printTokenHashes`
- sets: the variable named by `accessTokenVariable` (secret)

## GoogleFederatedAuth@2

Produces Google Cloud credentials in the form selected by `gcpCredentialType`. `accessToken` exchanges
the OIDC token at the Google Cloud Security Token Service, optionally impersonating a service account.
`credentialFile` writes the OIDC token and a credential configuration file for tools that perform the
exchange themselves. A configured workload identity pool, OIDC provider and IAM binding are a
prerequisite.

- inputs: `serviceConnection`, `gcpWorkloadIdentityProvider`, `gcpCredentialType`,
  `gcpServiceAccountEmail`, `gcpProjectId`, `gcpRegion`, `gcpScopes`, `gcpAccessTokenVariable`,
  `gcpTokenLifetimeSeconds`, `gcpStsTokenUrl`, `printOidcClaims`, `printTokenHashes`
- sets with `accessToken`: the variable named by `gcpAccessTokenVariable`, by default
  `GOOGLE_OAUTH_ACCESS_TOKEN` (secret), `GCP_ACCESS_TOKEN_EXPIRY`
- sets with `credentialFile`: `GOOGLE_APPLICATION_CREDENTIALS`
- sets with both: `GOOGLE_CLOUD_PROJECT`, `GOOGLE_REGION`

## CreateGitAskPassScript@1

Writes a git credential helper that prints an access token from the environment, and points
`GIT_ASKPASS` at it, so every git command in a step authenticates without a token in the git
configuration.

- inputs: `tokenEnvironmentVariable`, `scriptPath`
- sets: `GIT_ASKPASS`

## InstallTerraformCLI@1

Adds the Terraform CLI to `PATH` from the agent tool cache. A missing version, or a newer release
when `latest` is requested, is downloaded, checksum-verified and cached.

- inputs: `version` - `latest`, an exact version or a semver range

Token variables are secret, so later steps map them with `env:` under the name the consuming tool
expects. For examples, including the Azure DevOps Git access token, see the project README.
