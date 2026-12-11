
# DeviceCalendarOperation


## Properties

Name | Type
------------ | -------------
`action` | string
`event` | [DeviceCalendarEvent](DeviceCalendarEvent.md)
`eventRef` | string
`expectedVersion` | string
`overwrite` | boolean
`planId` | string
`planVersion` | number
`uid` | string

## Example

```typescript
import type { DeviceCalendarOperation } from ''

// TODO: Update the object below with actual values
const example = {
  "action": null,
  "event": null,
  "eventRef": null,
  "expectedVersion": null,
  "overwrite": null,
  "planId": null,
  "planVersion": null,
  "uid": null,
} satisfies DeviceCalendarOperation

console.log(example)

// Convert the instance to a JSON string
const exampleJSON: string = JSON.stringify(example)
console.log(exampleJSON)

// Parse the JSON string back to an object
const exampleParsed = JSON.parse(exampleJSON) as DeviceCalendarOperation
console.log(exampleParsed)
```

[[Back to top]](#) [[Back to API list]](../README.md#api-endpoints) [[Back to Model list]](../README.md#models) [[Back to README]](../README.md)


