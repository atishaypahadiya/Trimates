class Trimates < Formula
  desc "Three verifiers for your web app"
  homepage "https://github.com/atishaypahadiya/Trimates"
  url "https://registry.npmjs.org/trimates/-/trimates-0.4.0.tgz"
  sha256 "341ba9f7d2041a92cea03ba78b637167f767617723247f43eac96c3cf3a209c1"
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
