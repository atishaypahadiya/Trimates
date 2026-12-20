<?php
// Kerckhoffs fixture. Local only, never deployed.
$app->delete('/api/orders/{id}', fn ($request, $response, $args) => $response);
