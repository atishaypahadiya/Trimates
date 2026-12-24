class Trimates < Formula
  desc "Three verifiers for your web app"
  homepage "https://github.com/atishaypahadiya/Trimates"
  url "https://registry.npmjs.org/trimates/-/trimates-0.4.1.tgz"
  sha256 "012461ec512d5eea1925664efed2dc5e431ce2a6bbee41c27e266ea38482461a"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match "trimates #{version}", shell_output("#{bin}/trimates --version")
  end
end
