# ObsRequestAdvanced

Sends any OBS WebSocket v5 request to a connected OBS Studio instance, dynamically updating its input and output ports to match the selected request's official protocol definition.

Modeled after the Chataigne `OBS Websocket Advanced` module.

## Static Inputs

- **obsConnection**: The connection object from the **ObsConnect** operator.
- **Category**: Optional category filter (`All`, `general`, `config`, `scenes`, `inputs`, `scene items`, `filters`, `transitions`, `outputs`, `stream`, `record`, `media inputs`, `sources`, `ui`).
- **Request Type**: The OBS WebSocket v5 request to invoke (142 requests supported). Changing this dynamically rebuilds the request input and response output ports.
- **Send Request**: Trigger to execute the request.

## Dynamic Inputs

Automatically generated from the selected request's `requestFields`. Required fields are marked with `*` and optional fields with `(opt)`.

## Static Outputs

- **Success**: Boolean indicating if the request succeeded.
- **Raw Result**: Full response object returned by OBS.
- **On Result**: Trigger fired when the request completes (success or failure).
- **Error**: Error message string if the request fails.

## Dynamic Outputs

Automatically generated and typed from the selected request's `responseFields` (`String`, `Number`, `Boolean`, `Object`, `Array`).
