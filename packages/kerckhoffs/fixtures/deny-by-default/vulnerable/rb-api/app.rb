# Kerckhoffs fixture. Local only, never deployed.
require 'sinatra'

delete '/api/orders/:id' do
  { deleted: params['id'] }.to_s
end
