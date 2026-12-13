
# ServerAdminServerError

One failed request: where and how it failed, never who made it.

## Properties

Name | Type
------------ | -------------
`errorKind` | string
`method` | string
`occurredAt` | Date
`requestId` | string
`route` | string
`status` | number

## Example

```typescript
import type { ServerAdminServerError } from ''

// TODO: Update the object below with actual values
const example = {
  "errorKind": null,
  "method": null,
  "occurredAt": null,
  "requestId": null,
  "route": null,
  "status": null,
} satisfies ServerAdminServerError

console.log(example)

// Convert the instance to a JSON string
const exampleJSON: string = JSON.stringify(example)
console.log(exampleJSON)

// Parse the JSON string back to an object
const exampleParsed = JSON.parse(exampleJSON) as ServerAdminServerError
console.log(exampleParsed)
```

[[Back to top]](#) [[Back to API list]](../README.md#api-endpoints) [[Back to Model list]](../README.md#models) [[Back to README]](../README.md)


