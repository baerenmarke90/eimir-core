
# DeviceCalendarEvent


## Properties

Name | Type
------------ | -------------
`allDay` | boolean
`end` | Date
`endDate` | Date
`location` | string
`notes` | string
`start` | Date
`startDate` | Date
`title` | string
`url` | string

## Example

```typescript
import type { DeviceCalendarEvent } from ''

// TODO: Update the object below with actual values
const example = {
  "allDay": null,
  "end": null,
  "endDate": null,
  "location": null,
  "notes": null,
  "start": null,
  "startDate": null,
  "title": null,
  "url": null,
} satisfies DeviceCalendarEvent

console.log(example)

// Convert the instance to a JSON string
const exampleJSON: string = JSON.stringify(example)
console.log(exampleJSON)

// Parse the JSON string back to an object
const exampleParsed = JSON.parse(exampleJSON) as DeviceCalendarEvent
console.log(exampleParsed)
```

[[Back to top]](#) [[Back to API list]](../README.md#api-endpoints) [[Back to Model list]](../README.md#models) [[Back to README]](../README.md)


