// One person's second brain, in an Azure account they own: one small web app with a sign-in in front of it.
// `node src/cli.ts cloud make` runs this. The app registration for the sign-in is made by that command, because
// Azure's own way to put it in this file does not work for personal Microsoft accounts.

@description('The name of the app, which is also its address: https://<name>.azurewebsites.net')
param name string
param location string = resourceGroup().location
@description('The app registration that people sign in to.')
param clientId string
@description('The object ID of the one person who may come in.')
param ownerId string
@description('The SHA-256 of the key for AI tools. The key itself is never sent to Azure. Marked secure so that Azure leaves it out of its record of what was made.')
@secure()
param keyHash string
@description('Tells this app from another that may one day have its name.')
param mark string
@description('Decides when a day starts, such as Europe/London.')
param timeZone string = 'Etc/UTC'
@description('Decides how dates are written, such as en_GB.UTF-8.')
param language string = 'en_US.UTF-8'

// Lets the app prove itself to the sign-in, so that there is no password to keep or renew.
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-identity'
  location: location
  tags: { 'second-brain': mark }
}

// The smallest size with a backup every hour, and without a limit on minutes a day.
resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: '${name}-plan'
  location: location
  kind: 'linux'
  tags: { 'second-brain': mark }
  sku: { name: 'B1', capacity: 1 }
  properties: { reserved: true }
}

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: name
  location: location
  kind: 'app,linux'
  tags: { 'second-brain': mark }
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    siteConfig: {
      linuxFxVersion: 'NODE|24-lts'
      appCommandLine: 'node src/cli.ts cloud serve'
      alwaysOn: true
      numberOfWorkers: 1
      ftpsState: 'Disabled'
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      http20Enabled: true
      remoteDebuggingEnabled: false
    }
  }

  resource settings 'config' = {
    name: 'appsettings'
    properties: {
      SECOND_BRAIN_FOLDER: '/home/data/notes'
      SECOND_BRAIN_OWNER: ownerId
      SECOND_BRAIN_KEY_HASH: keyHash
      OVERRIDE_USE_MI_FIC_ASSERTION_CLIENTID: identity.properties.clientId
      WEBSITES_ENABLE_APP_SERVICE_STORAGE: 'true'
      SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'
      // Not two copies at once, which would share the notes without a lock. Azure may still overlap them for a moment during its own maintenance.
      WEBSITE_DISABLE_OVERLAPPED_RECYCLING: '1'
      TZ: timeZone
      LANG: language
    }
  }

  resource signIn 'config' = {
    name: 'authsettingsV2'
    properties: {
      platform: { enabled: true }
      globalValidation: {
        requireAuthentication: true
        unauthenticatedClientAction: 'RedirectToLoginPage'
        redirectToProvider: 'azureactivedirectory'
        // AI tools cannot sign in the way a person does. The app itself asks them for the key here.
        excludedPaths: [ '/mcp' ]
      }
      httpSettings: { requireHttps: true }
      identityProviders: {
        azureActiveDirectory: {
          enabled: true
          registration: {
            clientId: clientId
            clientSecretSettingName: 'OVERRIDE_USE_MI_FIC_ASSERTION_CLIENTID'
            openIdIssuer: '${environment().authentication.loginEndpoint}${tenant().tenantId}/v2.0'
          }
          validation: {
            defaultAuthorizationPolicy: { allowedPrincipals: { identities: [ ownerId ] } }
          }
        }
      }
      login: { tokenStore: { enabled: false } }
    }
  }

  // No way in with a password for the parts that put files on the app.
  resource ftp 'basicPublishingCredentialsPolicies' = {
    name: 'ftp'
    properties: { allow: false }
  }
  resource scm 'basicPublishingCredentialsPolicies' = {
    name: 'scm'
    properties: { allow: false }
  }
}

output host string = app.properties.defaultHostName
output identityPrincipalId string = identity.properties.principalId
